/**
 * The live bridge: keeps a RawSheet of the user's character in step with Foundry and runs the sheet's requests.
 * Everything Foundry-specific arrives through `env`, so this file is tested without Foundry.
 *
 * env: { getActor(), listCharacters(), chooseCharacter(id), userId, Hooks:{on(name, fn)}, config, getRollMode(), setRollMode(mode), versions, modules,
 *        toolLabel(key), enrich(html, item), concentrationDisabled(), actionStart(name), actionEnd(name),
 *        userName, isGM, getCombat(), encounterOptions() }
 */
import { extractSheet, list } from "./extract.mjs";
import { extractEncounter } from "./extract-encounter.mjs";
import { createActions, READ_ONLY, SERIAL } from "./actions.mjs";
import { summariseMessage } from "../model/rolls.mjs";

const NOT_LIVE = "Not connected to the game yet.";

/**
 * A ChatMessage reduced to what the result strip needs. A roll whose result Foundry hides from this user (a blind,
 * "GM only" roll) crosses over as `hidden` with no numbers at all.
 */
export function plainMessage(msg) {
  const visible = msg?.isContentVisible ?? (msg?.blind !== true);
  if ( !visible && list(msg?.rolls).length ) {
    return { id: msg?.id, flavor: msg?.flavor, title: msg?.title, type: msg?.flags?.dnd5e?.roll?.type, hidden: true, rolls: [] };
  }
  return {
    id: msg?.id,
    flavor: msg?.flavor,
    title: msg?.title,
    type: msg?.flags?.dnd5e?.roll?.type,
    rolls: list(msg?.rolls).map(r => ({
      total: r?.total,
      formula: r?.formula,
      dice: list(r?.dice).map(d => ({
        faces: d?.faces,
        results: list(d?.results).filter(x => x?.active !== false).map(x => x?.result)
      }))
    }))
  };
}

/** Every die of a roll, whether the roll is Foundry's own object or still the plain data it is stored as. */
function diceOf(roll) {
  if ( roll?.dice !== undefined ) return list(roll.dice);
  const found = [];
  const walk = term => {
    if ( Array.isArray(term) ) return term.forEach(walk);
    if ( !term || (typeof term !== "object") ) return;
    if ( ("faces" in term) && Array.isArray(term.results) ) found.push(term);
    for ( const key of ["terms", "rolls", "term", "roll"] ) walk(term[key]);
  };
  walk(roll?.terms);
  return found;
}

/**
 * What tells one roll's message from any other before it has an id: every formula, total and die as it fell.
 * The same for a message about to be sent from this client and for that message when it comes back from the server.
 */
export function rollPrint(msg) {
  const rolls = list(msg?.rolls).map(r => {
    if ( typeof r !== "string" ) return r;
    try { return JSON.parse(r); } catch { return {}; }
  });
  if ( !rolls.length ) return "";
  return JSON.stringify(rolls.map(r => [String(r?.formula ?? ""), Number(r?.total),
    diceOf(r).map(d => JSON.stringify([d?.faces, list(d?.results).map(x => x?.result)])).sort()]));
}

const SENT_MS = 60000;

export class LiveBridge {
  constructor(env, { debounceMs = 50, maxRolls = 10 } = {}) {
    this.env = env;
    this.debounceMs = debounceMs;
    this.maxRolls = maxRolls;
    this.status = "loading";
    this.sheet = null;
    this.rolls = [];
    /** dnd5e's open roll window as plain data (bridge/prompts.mjs), or null. The sheet draws its own roll box from it. */
    this.prompt = null;
    this.actions = createActions(env);
    this._subs = new Set();
    this._pending = new Set();
    this._writes = Promise.resolve();
    this._timer = null;
    /** The running encounter as plain data (bridge/extract-encounter.mjs), or null. */
    this.encounter = null;
    this._encounterJson = "null";
    this._encounterTimer = null;
    /** Rolls this client has sent to the chat and not yet seen come back: [{ print, at }]. */
    this._sent = [];
  }

  subscribe(fn) {
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  _emit(event) {
    for ( const fn of [...this._subs] ) {
      try { fn(event); } catch (err) { console.error("Sheet Companion | subscriber failed", err); }
    }
  }

  /** Begin watching the character. Call once Foundry is ready. */
  start() {
    const { Hooks } = this.env;
    const mine = doc => {
      const actor = this.env.getActor();
      if ( !actor || !doc ) return false;
      return (doc === actor) || (doc.parent === actor) || (doc.parent?.parent === actor) || (doc.id === actor.id);
    };
    // While an encounter is on the page, anyone's hit points and conditions may be on it too.
    const onDoc = doc => { if ( mine(doc) ) this.refresh(); if ( this.encounter ) this.refreshEncounter(); };
    for ( const name of ["updateActor", "createItem", "updateItem", "deleteItem",
      "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"] ) Hooks.on(name, onDoc);
    Hooks.on("updateUser", user => { if ( user?.id === this.env.userId ) this.refresh(); });
    // The same user may be rolling at the desktop too, and both clients see every message of theirs. Foundry runs
    // "preCreate" only on the client a message is sent from, so that is where this client's own rolls are noted.
    Hooks.on("preCreateChatMessage", msg => { this._onSend(msg); });
    Hooks.on("createChatMessage", msg => this._onMessage(msg));
    for ( const name of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant", "deleteCombatant",
      "combatTurnChange", "updateToken", "updateActorDelta", "updateScene"] ) Hooks.on(name, () => this.refreshEncounter());
    this.readNow();
    this.readEncounterNow();
    this.setStatus("live");
  }

  /** A message this client is about to send. Never stops or changes it. */
  _onSend(msg) {
    try {
      const print = rollPrint(msg);
      const now = Date.now();
      this._sent = this._sent.filter(s => now - s.at < SENT_MS);
      if ( print ) this._sent.push({ print, at: now });
    } catch (err) { console.error("Sheet Companion | could not note a roll being sent", err); }
  }

  /** Whether this message is one this client sent (and not the same user's other client). Each is counted once. */
  _sentHere(msg) {
    let print = "";
    try { print = rollPrint(msg); } catch { return false; }
    const now = Date.now();
    const at = this._sent.findIndex(s => (s.print === print) && (now - s.at < SENT_MS));
    if ( !print || (at < 0) ) return false;
    this._sent.splice(at, 1);
    return true;
  }

  _onMessage(msg) {
    const author = msg?.author?.id ?? msg?.user?.id ?? msg?.author;
    if ( author !== this.env.userId ) return;
    const own = this._sentHere(msg);
    let roll = null;
    try { roll = summariseMessage(plainMessage(msg)); } catch (err) { console.error("Sheet Companion | roll summary failed", err); }
    if ( !roll ) return;
    this.rolls = [roll, ...this.rolls].slice(0, this.maxRolls);
    // `own`: rolled from this client. The sheet holds those up on its result card; the rest only join the list.
    this._emit({ type: "roll", roll, rolls: this.rolls, own });
  }

  setStatus(status) {
    if ( status === this.status ) return;
    this.status = status;
    this._emit({ type: "status", status });
  }

  /** dnd5e opened, changed or closed its roll window. */
  setPrompt(prompt) {
    this.prompt = prompt ?? null;
    this._emit({ type: "prompt", prompt: this.prompt });
  }

  /** Re-read the character soon. A burst of changes gives one update. */
  refresh() {
    if ( this._timer !== null ) return;
    this._timer = setTimeout(() => { this._timer = null; this.readNow(); }, this.debounceMs);
  }

  /** Re-read the encounter soon. A burst of changes (a round of initiative rolls) gives one update. */
  refreshEncounter() {
    if ( this._encounterTimer !== null ) return;
    this._encounterTimer = setTimeout(() => { this._encounterTimer = null; this.readEncounterNow(); }, this.debounceMs);
  }

  /** Tells the sheet only when what it would show has changed. */
  readEncounterNow() {
    const env = this.env;
    let encounter = null;
    try { encounter = extractEncounter(env.getCombat?.() ?? null, env.encounterOptions?.() ?? {}); }
    catch (err) { console.error("Sheet Companion | could not read the encounter", err); return; }
    const json = JSON.stringify(encounter);
    if ( json === this._encounterJson ) return;
    this._encounterJson = json;
    this.encounter = encounter;
    this._emit({ type: "encounter", encounter });
  }

  readNow() {
    const env = this.env;
    try {
      const actor = env.getActor();
      this.sheet = extractSheet(actor, {
        config: env.config, rollMode: env.getRollMode?.(), versions: env.versions, modules: env.modules, toolLabel: env.toolLabel,
        characters: env.listCharacters?.()
      });
      // A login with no character (a GM, or a player not yet given one) has no character pages to show.
      if ( !actor ) Object.assign(this.sheet, { noCharacter: true, gm: !!env.isGM, userName: String(env.userName ?? "") });
    } catch (err) {
      console.error("Sheet Companion | could not read the character", err);
      return;
    }
    this._emit({ type: "sheet", sheet: this.sheet });
  }

  toast(message, level = "info") {
    this._emit({ type: "toast", message: String(message), level });
  }

  /**
   * Run one of the actions in bridge/actions.mjs.
   * The same roll tapped twice while the first is still running is ignored; writes queue (see SERIAL).
   * @returns {Promise<{ok:true,data?:any}|{ok:false,error:string}>}
   */
  async act(name, args = {}) {
    if ( this.status !== "live" ) {
      this.toast(NOT_LIVE, "warn");
      return { ok: false, error: NOT_LIVE };
    }
    const fn = this.actions[name];
    if ( typeof fn !== "function" ) return { ok: false, error: `Unknown action "${name}".` };
    const readOnly = READ_ONLY.has(name);
    const key = `${name}:${JSON.stringify(args)}`;
    // A roll tapped twice is one roll. Queued writes are each meant ("3 damage" twice is 6), so they all run.
    if ( !SERIAL.has(name) && this._pending.has(key) ) return { ok: false, error: "Already in progress." };
    this._pending.add(key);
    if ( !readOnly ) this.env.actionStart?.(name);
    try {
      const run = () => fn(args ?? {});
      // Writes queue behind each other (see SERIAL); a failed one doesn't hold up the next.
      const data = await (SERIAL.has(name) ? (this._writes = this._writes.then(run, run)) : run());
      return { ok: true, data: readOnly ? data : undefined };
    } catch (err) {
      const error = err?.message ?? String(err);
      console.error(`Sheet Companion | ${name} failed`, err);
      this.toast(error, "error");
      return { ok: false, error };
    } finally {
      this._pending.delete(key);
      if ( !readOnly ) {
        this.env.actionEnd?.(name);
        this.refresh();
      }
    }
  }
}
