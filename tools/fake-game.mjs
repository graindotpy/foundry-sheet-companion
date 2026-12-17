/**
 * A pretend Foundry for the smoke tests: a /join and a /game page that behave like the real ones as far as the app
 * cares (a greyed-out user, a body fixed in place, an actor with the dnd5e calls the bridge makes). No Foundry code.
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));

const JOIN = `<!doctype html><html><head><title>join</title></head><body><form id="join-game" onsubmit="document.cookie='session=1; path=/'; location.href='game'; return false;">
<select name="userid"><option value=""></option><option value="u1" disabled>Akra</option><option value="u2">Other</option></select>
<input name="password" type="password"><button name="join">Join</button></form></body></html>`;
// Foundry's game page fixes <body> in place, which makes it a layer of its own: the sheet and dnd5e's windows must share it.
const GAME = `<!doctype html><html><head><title>game</title><style>body { position: fixed; inset: 0; margin: 0; }</style></head><body><div id="interface">Foundry UI</div>
<script type="module">
import { fakeActor, CONFIG_DND5E } from "/fixtures/fake-actor.mjs";
const actor = fakeActor();
actor.type = "character"; actor.isOwner = true;
const items = actor.items; actor.items = Object.assign(items, { get: id => items.find(i => i.id === id) });
// A message sent from this client: Foundry runs "preCreate" here only, then "create" on every client of the user.
const send = message => { hooks.preCreateChatMessage?.forEach(fn => fn(message)); setTimeout(() => hooks.createChatMessage?.forEach(fn => fn({ ...message })), 30); };
// dnd5e's roll window, in the shape dnd5e 5 gives it: a title, a line per formula with its own bonus field, the roll
// mode and the answers. Like the real one it redraws the formula part (bonus fields included) when anything changes.
let wins = 0;
const ask = (title, bases, answers = [["advantage", "Advantage"], ["normal", "Normal", true], ["disadvantage", "Disadvantage"]]) => new Promise(done => {
  bases = [bases].flat();
  const win = document.createElement("dialog");
  win.id = "roll-configuration-" + (++wins);
  win.className = "application dnd5e2 roll-configuration";
  win.style.cssText = "z-index: 101; width: 390px; left: 0; top: 240px; position: absolute;";
  win.innerHTML = '<header class="window-header"><h1 class="window-title">' + title + '</h1><h2 class="window-subtitle">Akra Stonehammer</h2>'
    + '<button type="button" class="header-control" data-action="close">x</button></header>'
    + '<form class="window-content"><div class="rolls"></div>'
    + '<fieldset><div class="form-group"><label>Roll Mode</label><div class="form-fields"><select name="rollMode">'
    + '<option value="publicroll" selected>Public Roll</option><option value="gmroll">Private GM Roll</option><option value="blindroll">Blind GM Roll</option><option value="selfroll">Self Roll</option>'
    + '</select></div></div></fieldset>'
    + '<nav class="dialog-buttons">' + answers.map(([action, label, usual]) => '<button type="submit" data-action="' + action + '"' + (usual ? " autofocus" : "") + '>' + label + '</button>').join("") + '</nav></form>';
  const form = win.querySelector("form");
  const entered = () => bases.map((base, i) => form.elements["roll." + i + ".situational"]?.value.trim() ?? "");
  const draw = bonuses => {
    win.querySelector(".rolls").innerHTML = '<ul class="formulas unlist">' + bases.map((base, i) => '<li><div class="formula-line"><span class="formula"></span><span class="label">Formula</span></div>'
      + '<div class="form-group"><input type="text" name="roll.' + i + '.situational" placeholder="Situational Bonus"></div></li>').join("") + '</ul>';
    win.querySelectorAll(".formula").forEach((el, i) => { el.textContent = bases[i] + (bonuses[i] ? " + " + bonuses[i] : ""); });
    win.querySelectorAll(".rolls input").forEach((el, i) => { el.value = bonuses[i] ?? ""; });
  };
  draw([]);
  form.addEventListener("change", () => { const bonuses = entered(); window.redraws = (window.redraws ?? 0) + 1; setTimeout(() => draw(bonuses), 10); });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const bonuses = entered();
    const answer = { action: event.submitter?.dataset.action, bonus: bonuses[0], bonuses, rollMode: form.elements.rollMode.value };
    win.remove(); done(answer);
  });
  win.querySelector('[data-action="close"]').addEventListener("click", () => { win.remove(); done(null); });
  document.body.appendChild(win);
  win.show();
});
// A damage roll with two formulas (the weapon's own and a rider), each with its own bonus field.
for ( const it of items ) {
  const acts = it.system.activities;
  it.system.activities = Object.assign(acts, { get: id => acts.find(a => a.id === id) });
  for ( const a of acts ) a.rollDamage = async (config, dialog) => {
    const answer = dialog?.configure === false ? { action: "normal", bonuses: ["", ""] } : await ask("Damage Roll", ["1d6 + 2", "1d4"], [["critical", "Critical Hit"], ["normal", "Normal", true]]);
    if ( !answer ) return null;
    window.rolled = (window.rolled ?? 0) + 1;
    window.lastRoll = answer;
    send({ id: "m" + window.rolled, author: { id: "u1" }, flavor: it.name + ": damage",
      flags: { dnd5e: { roll: { type: "damage" } } }, rolls: [{ total: 6, formula: "1d6 + 2", dice: [{ faces: 6, results: [{ result: 4, active: true }] }] },
        { total: 3, formula: "1d4", dice: [{ faces: 4, results: [{ result: 3, active: true }] }] }] });
  };
}
// A window that is not a roll (dnd5e's rest window): the sheet lifts it over itself as it is.
const rest = () => new Promise(done => {
  const win = document.createElement("dialog");
  win.id = "short-rest";
  win.className = "application dnd5e2 rest";
  win.style.cssText = "z-index: 101; width: 390px; left: 0; top: 240px; position: absolute;";
  win.innerHTML = '<button type="button" data-action="close">Close</button><button type="submit" data-action="rest">Rest</button>';
  win.querySelector('[data-action="rest"]').addEventListener("click", () => { win.remove(); window.rested = (window.rested ?? 0) + 1; done(true); });
  win.querySelector('[data-action="close"]').addEventListener("click", () => { win.remove(); done(false); });
  document.body.appendChild(win);
  win.show();
});
actor.shortRest = () => rest();
actor.rollSkill = async (config, dialog) => {
  const answer = dialog?.configure === false ? { action: "normal", bonus: "", rollMode: "publicroll" } : await ask("Skill check", "1d20 + 2");
  if ( !answer ) return null;
  window.rolled = (window.rolled ?? 0) + 1;
  window.lastRoll = answer;
  const extra = Number(answer.bonus) || 0;
  send({ id: "m" + window.rolled, author: { id: "u1" }, flavor: "Skill check",
    flags: { dnd5e: { roll: { type: "skill" } } }, rolls: [{ total: 14 + extra, formula: "1d20 + 2" + (extra ? " + " + extra : ""), dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
};
// The same user rolling at the desktop: the message reaches this client like any other.
window.elsewhere = () => hooks.createChatMessage?.forEach(fn => fn({ id: "desk1", author: { id: "u1" }, flavor: "Desk roll",
  flags: { dnd5e: { roll: { type: "skill" } } }, rolls: [{ total: 9, formula: "1d20 + 2", dice: [{ faces: 20, results: [{ result: 7, active: true }] }] }] }));
actor.update = async changes => { Object.entries(changes).forEach(([k, v]) => { if ( k === "system.attributes.hp.value" ) actor.system.attributes.hp.value = v; if ( k === "system.attributes.hp.temp" ) actor.system.attributes.hp.temp = v ?? 0; }); hooks.updateActor?.forEach(fn => fn(actor)); };
actor.challengeConcentration = async () => {};
const hooks = {};
window.Hooks = { on: (n, fn) => (hooks[n] ??= []).push(fn) };
window.CONFIG = { DND5E: CONFIG_DND5E };
window.TextEditor = { enrichHTML: async html => html };
window.CONST = { DICE_ROLL_MODES: { PUBLIC: "publicroll", PRIVATE: "gmroll", BLIND: "blindroll", SELF: "selfroll" } };
window.ui = { notifications: { notify() {} } };
// Like Foundry: a complaint about the screen size every time the window changes size (a phone's keyboard opening).
window.addEventListener("resize", () => window.ui.notifications.notify("ERROR.RESOLUTION.Scale", "error", { permanent: true, format: { curWidth: innerWidth, curHeight: innerHeight, reqWidth: 1024, reqHeight: 768 } }));
const listeners = { modifyDocument: [() => {}] };
// /game?gm=1 is the same page for a GM login with no character of its own. Like Foundry, "the active GM" is a user,
// not a connection: this user is it (the getters sit on the classes, as Foundry's do).
const asGM = new URLSearchParams(location.search).has("gm");
class FakeUser { get isActiveGM() { return this === window.game.users.activeGM; } }
class FakeUsers {
  get activeGM() { return this.getDesignatedUser(u => u.active && u.isGM); }
  getDesignatedUser(test) { return this.contents.find(test) ?? null; }
  [Symbol.iterator]() { return this.contents[Symbol.iterator](); }
}
const me = Object.assign(new FakeUser(), asGM ? { id: "gm", name: "Adam", isGM: true, active: true, character: null } : { id: "u1", name: "Akra's player", active: true, character: actor });
const others = asGM ? [{ id: "u1", active: true }] : [Object.assign(new FakeUser(), { id: "gm", isGM: true, active: true })];
// A fight, in the shape Foundry's Combat has for this user: window.fight.start(), .next(), .end() move it along and
// fire the hooks every client gets.
const fighter = (id, name, initiative, more = {}) => ({ id, name, initiative, hidden: false, isOwner: asGM, permission: asGM ? 3 : 0, defeated: false,
  get visible() { return this.isOwner || !this.hidden; }, get isDefeated() { return this.defeated; },
  actor: { temporaryEffects: [], system: { attributes: { hp: { value: 20, max: 20, temp: 0 } } } }, ...more });
const combats = [];
const fire = (name, ...args) => hooks[name]?.forEach(fn => fn(...args));
window.fight = {
  start() {
    const turns = [fighter("c1", "Hobgoblin Captain", 19), fighter("c2", "Akra Stonehammer", 17, { isOwner: true, permission: 3, actor }),
      fighter("c3", "Goblin Ambusher", 12, { hidden: true }), fighter("c4", "Goblin", 8)];
    const combat = { id: "fight1", active: true, scene: null, round: 1, turn: 0, turns, get combatant() { return this.turns[this.turn]; }, get started() { return this.round > 0; } };
    combats.push(combat);
    fire("createCombat", combat);
  },
  next() {
    const combat = combats[0];
    combat.turn += 1;
    if ( combat.turn >= combat.turns.length ) { combat.turn = 0; combat.round += 1; }
    fire("updateCombat", combat, { turn: combat.turn, round: combat.round });
    fire("combatTurnChange", combat, {}, { turn: combat.turn, round: combat.round });
  },
  fell(id) {
    const c = combats[0].turns.find(t => t.id === id);
    c.defeated = true; c.actor.system.attributes.hp.value = 0;
    fire("updateCombatant", c, { defeated: true });
  },
  end() { const [combat] = combats.splice(0, 1); fire("deleteCombat", combat); }
};
window.game = {
  version: "13.351", system: { id: "dnd5e", version: "5.3.3", flags: { needsMigrationVersion: "5.3.0" } }, world: { flags: {} }, user: me, combats: { contents: combats },
  users: Object.assign(new FakeUsers(), { contents: [me, ...others] }),
  actors: { filter: fn => [actor].filter(fn) }, modules: { filter: () => [] },
  // /game?gm=1&stale=1: the world's data was last brought up to date by an older dnd5e.
  settings: { get: (ns, key) => key === "rollMode" ? "publicroll" : key === "systemMigrationVersion" ? (new URLSearchParams(location.search).has("stale") ? "5.0.0" : "5.3.3") : false, set: async () => {} },
  socket: { listeners: n => [...(listeners[n] ?? [])], off: n => { listeners[n] = []; }, on: (n, fn) => (listeners[n] ??= []).push(fn), io: { on() {} } },
  i18n: { localize: s => s, format: s => s }
};
// At "ready" dnd5e asks any GM client whether the world's data needs bringing up to date, and does it there and then.
const newerThan = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }) > 0;
setTimeout(() => {
  const g = window.game;
  window.activeGMAtReady = g.user.isActiveGM;
  const cv = g.settings.get("dnd5e", "systemMigrationVersion") || g.world.flags.dnd5e?.version;
  window.migratedHere = !!g.user.isGM && (!cv || newerThan(g.system.flags.needsMigrationVersion, cv));
  g.ready = true;
}, 400);
</script></body></html>`;


/**
 * @param {object} [options]
 * @param {boolean} [options.login]  Send /game to /join until the join form has been submitted, like Foundry.
 * @param {{user: string, password: string}} [options.gate]  Ask for this username and password (HTTP Basic) before
 *   anything else, like a web server that guards the game's address.
 * @returns {Promise<{base: string, port: number, close: Function}>}
 */
export async function startFakeGame({ login = false, port = 0, gate = null } = {}) {
  const pass = gate ? `Basic ${Buffer.from(`${gate.user}:${gate.password}`).toString("base64")}` : "";
  const server = createServer((req, res) => {
    if ( gate && (req.headers.authorization !== pass) ) { res.writeHead(401, { "www-authenticate": 'Basic realm="restricted"', "content-length": 0 }); return res.end(); }
    const path = new URL(req.url, "http://x").pathname;
    const html = body => { res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" }); res.end(body); };
    if ( path === "/join" ) return html(JOIN);
    if ( path === "/game" ) {
      if ( login && !/\bsession=1\b/.test(req.headers.cookie ?? "") ) { res.writeHead(302, { location: "/join" }); return res.end(); }
      return html(GAME);
    }
    if ( path.startsWith("/fixtures/") ) { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(readFileSync(join(REPO, "tests", path))); }
    res.writeHead(404); res.end();
  }).listen(port, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  return { base: `http://127.0.0.1:${server.address().port}`, port: server.address().port,
    close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) };
}
