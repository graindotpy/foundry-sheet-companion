/**
 * The live bridge: keeps a RawSheet of the user's character in step with Foundry and runs the sheet's requests.
 * Everything Foundry-specific arrives through `env`, so this file is tested without Foundry.
 *
 * env: { getActor(), listCharacters(), chooseCharacter(id), userId, Hooks:{on(name, fn)}, config, getRollMode(), setRollMode(mode), versions, modules,
 *        toolLabel(key), enrich(html, item), concentrationDisabled(), actionStart(name), actionEnd(name) }
 */
import { extractSheet, list } from "./extract.mjs";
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
    const onDoc = doc => { if ( mine(doc) ) this.refresh(); };
    for ( const name of ["updateActor", "createItem", "updateItem", "deleteItem",
      "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"] ) Hooks.on(name, onDoc);
    Hooks.on("updateUser", user => { if ( user?.id === this.env.userId ) this.refresh(); });
    Hooks.on("createChatMessage", msg => this._onMessage(msg));
    this.readNow();
    this.setStatus("live");
  }

  _onMessage(msg) {
    const author = msg?.author?.id ?? msg?.user?.id ?? msg?.author;
    if ( author !== this.env.userId ) return;
    let roll = null;
    try { roll = summariseMessage(plainMessage(msg)); } catch (err) { console.error("Sheet Companion | roll summary failed", err); }
    if ( !roll ) return;
    this.rolls = [roll, ...this.rolls].slice(0, this.maxRolls);
    this._emit({ type: "roll", roll, rolls: this.rolls });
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

  readNow() {
    const env = this.env;
    try {
      this.sheet = extractSheet(env.getActor(), {
        config: env.config, rollMode: env.getRollMode?.(), versions: env.versions, modules: env.modules, toolLabel: env.toolLabel,
        characters: env.listCharacters?.()
      });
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
