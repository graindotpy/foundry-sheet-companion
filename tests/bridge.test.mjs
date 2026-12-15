import test from "node:test";
import assert from "node:assert/strict";
import { LiveBridge, plainMessage, rollPrint } from "../web/bridge/live-bridge.mjs";
import { SnapshotBridge } from "../web/bridge/snapshot-bridge.mjs";
import { relabel, standIn, installGuard, standDownGM, leaveMigration } from "../web/bridge/guard.mjs";
import { isSizeComplaint } from "../web/bridge/dialogs.mjs";
import { fakeActor, fakeEnv } from "./fixtures/fake-actor.mjs";

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** A fake Foundry around the fake actor: hooks that can be fired, and a record of every call the actions make. */
function world({ concentrating = true } = {}) {
  const calls = [];
  const hooks = {};
  const actor = fakeActor();
  const record = name => (...args) => { calls.push([name, ...args]); return Promise.resolve(); };
  for ( const m of ["rollAbilityCheck", "rollSavingThrow", "rollSkill", "rollToolCheck", "rollInitiative", "rollInitiativeDialog",
    "rollDeathSave", "rollHitDie", "shortRest", "longRest", "update", "challengeConcentration"] ) actor[m] = record(m);
  actor.getConcentrationDC = dmg => Math.max(10, Math.floor(dmg / 2));
  actor.concentration.effects = new Set(concentrating ? [{}] : []);
  const items = actor.items;
  actor.items = { get: id => items.find(i => i.id === id), contents: items };
  for ( const it of items ) {
    it.update = (...args) => { calls.push(["item.update", it.id, ...args]); return Promise.resolve(); };
    it.use = (...args) => { calls.push(["item.use", it.id, ...args]); return Promise.resolve(); };
    const acts = it.system.activities;
    for ( const a of acts ) {
      a.use = (...args) => { calls.push(["activity.use", a.id, ...args]); return Promise.resolve(); };
      a.rollDamage = (...args) => { calls.push(["activity.rollDamage", a.id, ...args]); return Promise.resolve(); };
      a.rollAttack = (...args) => { calls.push(["activity.rollAttack", a.id, ...args]); return Promise.resolve(); };
    }
    it.system.activities = { get: id => acts.find(a => a.id === id), contents: acts };
  }
  const env = {
    ...fakeEnv(),
    userId: "me",
    getActor: () => actor,
    Hooks: { on: (name, fn) => { (hooks[name] ??= []).push(fn); } },
    getRollMode: () => "publicroll",
    setRollMode: mode => { calls.push(["setRollMode", mode]); },
    enrich: async html => `<p>${html}</p>`,
    actionStart: name => calls.push(["actionStart", name]),
    actionEnd: name => calls.push(["actionEnd", name])
  };
  const fire = (name, ...args) => (hooks[name] ?? []).forEach(fn => fn(...args));
  return { env, actor, calls, fire, named: name => calls.filter(c => c[0] === name) };
}

function started(opts) {
  const w = world(opts);
  const bridge = new LiveBridge(w.env, { debounceMs: 10 });
  const events = [];
  bridge.subscribe(e => events.push(e));
  bridge.start();
  return { ...w, bridge, events };
}

test("start reads the character and goes live", () => {
  const { bridge, events } = started();
  assert.equal(bridge.status, "live");
  assert.equal(bridge.sheet.name, "Akra Stonehammer");
  assert.deepEqual(events.map(e => e.type), ["sheet", "status"]);
});

test("nothing is sent while not live", async () => {
  const w = world();
  const bridge = new LiveBridge(w.env);
  const events = [];
  bridge.subscribe(e => events.push(e));
  const result = await bridge.act("rollSkill", { skill: "ath" });
  assert.equal(result.ok, false);
  assert.match(result.error, /Not connected/);
  assert.deepEqual(w.calls, []);
  assert.equal(events[0].type, "toast");
});

test("an unknown action is refused", async () => {
  const { bridge } = started();
  assert.deepEqual(await bridge.act("deleteWorld"), { ok: false, error: 'Unknown action "deleteWorld".' });
});

test("rolls go to dnd5e's own functions; a long press skips the options dialog", async () => {
  const { bridge, named } = started();
  assert.deepEqual(await bridge.act("rollSkill", { skill: "ath" }), { ok: true, data: undefined });
  await bridge.act("rollSave", { ability: "wis", fast: true });
  await bridge.act("rollAbility", { ability: "str" });
  await bridge.act("rollTool", { tool: "herb" });
  await bridge.act("rollDeathSave", {});
  await bridge.act("rollHitDie", { denomination: "d8" });
  await bridge.act("rollInitiative", {});
  await bridge.act("rollInitiative", { fast: true });
  assert.deepEqual(named("rollSkill")[0], ["rollSkill", { skill: "ath" }, {}]);
  assert.deepEqual(named("rollSavingThrow")[0], ["rollSavingThrow", { ability: "wis" }, { configure: false }]);
  assert.deepEqual(named("rollAbilityCheck")[0], ["rollAbilityCheck", { ability: "str" }, {}]);
  assert.deepEqual(named("rollToolCheck")[0], ["rollToolCheck", { tool: "herb" }, {}]);
  assert.deepEqual(named("rollDeathSave")[0], ["rollDeathSave", {}, {}]);
  assert.deepEqual(named("rollHitDie")[0], ["rollHitDie", { denomination: "d8" }]);
  assert.equal(named("rollInitiativeDialog").length, 1);
  assert.deepEqual(named("rollInitiative")[0], ["rollInitiative", { createCombatants: true }]);
});

test("using an item never asks for a template, and an item with nothing to use shows its card", async () => {
  const { bridge, named } = started();
  await bridge.act("useItem", { itemId: "mace", activityId: "maceAtk" });
  await bridge.act("useItem", { itemId: "flame" });
  await bridge.act("useItem", { itemId: "rope" });
  await bridge.act("rollDamage", { itemId: "mace", activityId: "maceAtk" });
  assert.deepEqual(named("activity.use"), [
    ["activity.use", "maceAtk", { create: { measuredTemplate: false } }],
    ["activity.use", "flameSave", { create: { measuredTemplate: false } }]]);
  assert.deepEqual(named("item.use"), [["item.use", "rope"]]);
  assert.deepEqual(named("activity.rollDamage"), [["activity.rollDamage", "maceAtk", {}, {}]]);
});

test("a missing item fails with a toast and does not throw", async () => {
  const { bridge, events } = started();
  const result = await bridge.act("useItem", { itemId: "gone" });
  assert.equal(result.ok, false);
  assert.match(result.error, /no longer on the sheet/);
  assert.equal(events.at(-1).type, "toast");
  assert.equal(events.at(-1).level, "error");
});

test("damage: temp HP first, dnd5e's own prompt switched off, one concentration prompt raised here", async () => {
  const { bridge, named } = started();
  await bridge.act("applyHp", { mode: "damage", amount: 12 });
  assert.deepEqual(named("update")[0], ["update", { "system.attributes.hp.value": 24, "system.attributes.hp.temp": null },
    { dnd5e: { concentrationCheck: false } }]);
  assert.deepEqual(named("challengeConcentration"), [["challengeConcentration", { dc: 10 }]]);
});

test("heal, set and temp HP stay inside 0..max and raise no prompt unless HP was lost", async () => {
  const { bridge, named } = started();
  await bridge.act("applyHp", { mode: "heal", amount: 100 });
  await bridge.act("applyHp", { mode: "temp", amount: 9 });
  await bridge.act("applyHp", { mode: "set", amount: 999 });
  await bridge.act("applyHp", { mode: "damage", amount: -5 });
  assert.deepEqual(named("update").map(c => c[1]), [
    { "system.attributes.hp.value": 38, "system.attributes.hp.temp": 5 },
    { "system.attributes.hp.value": 31, "system.attributes.hp.temp": 9 },
    { "system.attributes.hp.value": 38, "system.attributes.hp.temp": 5 },
    { "system.attributes.hp.value": 31, "system.attributes.hp.temp": 5 }]);
  assert.equal(named("challengeConcentration").length, 0);
  assert.equal((await bridge.act("applyHp", { mode: "explode", amount: 1 })).ok, false);
});

test("no concentration prompt when not concentrating", async () => {
  const { bridge, named } = started({ concentrating: false });
  await bridge.act("applyHp", { mode: "damage", amount: 30 });
  assert.equal(named("challengeConcentration").length, 0);
});

test("slots, uses, quantity, equipped and inspiration write only the character's own data, clamped", async () => {
  const { bridge, named, calls } = started();
  await bridge.act("setSlots", { key: "spell1", value: 9 });
  await bridge.act("setSlots", { key: "spell1", value: -2 });
  assert.equal((await bridge.act("setSlots", { key: "__proto__.x", value: 1 })).ok, false);
  await bridge.act("setItemUses", { itemId: "channel", value: 5 });
  await bridge.act("setItemQuantity", { itemId: "potion", quantity: 2 });
  await bridge.act("setEquipped", { itemId: "shield", equipped: false });
  await bridge.act("toggleInspiration");
  assert.deepEqual(named("update").map(c => c[1]), [{ "system.spells.spell1.value": 4 }, { "system.spells.spell1.value": 0 },
    { "system.attributes.inspiration": false }]);
  assert.deepEqual(calls.filter(c => c[0] === "item.update").map(c => [c[1], c[2]]), [
    ["channel", { "system.uses.value": 2 }], ["potion", { "system.quantity": 2 }], ["shield", { "system.equipped": false }]]);
});

test("uses are written as 'spent' on dnd5e versions that store them that way", async () => {
  const { bridge, actor, calls } = started();
  actor.items.get("channel").system._source = { uses: { spent: 1, max: "2" } };
  await bridge.act("setItemUses", { itemId: "channel", value: 0 });
  assert.deepEqual(calls.find(c => c[0] === "item.update").slice(1), ["channel", { "system.uses.spent": 2 }]);
});

test("the same request tapped twice runs once; different requests both run", async () => {
  const { bridge, actor, named } = started();
  let release;
  actor.rollSkill = (...args) => new Promise(r => { release = r; });
  const first = bridge.act("rollSkill", { skill: "ath" });
  const second = await bridge.act("rollSkill", { skill: "ath" });
  assert.deepEqual(second, { ok: false, error: "Already in progress." });
  assert.equal((await bridge.act("rollSave", { ability: "con" })).ok, true);
  release();
  assert.equal((await first).ok, true);
  assert.equal(named("rollSavingThrow").length, 1);
  assert.equal((await bridge.act("rollSave", { ability: "con" })).ok, true);
});

test("actions are bracketed for the dialog lifter; reading a description is not", async () => {
  const { bridge, named } = started();
  await bridge.act("shortRest");
  const described = await bridge.act("describeItem", { itemId: "mace" });
  assert.deepEqual(described, { ok: true, data: { html: "<p></p>" } });
  assert.deepEqual(named("actionStart"), [["actionStart", "shortRest"]]);
  assert.deepEqual(named("actionEnd"), [["actionEnd", "shortRest"]]);
});

test("a burst of changes gives one sheet update; other actors' changes give none", async () => {
  const { bridge, events, fire, actor } = started();
  events.length = 0;
  for ( let i = 0; i < 5; i++ ) fire("updateActor", actor);
  fire("updateItem", { parent: actor });
  fire("createActiveEffect", { parent: { parent: actor } });
  fire("updateActor", { id: "someone-else" });
  await sleep(40);
  assert.deepEqual(events.map(e => e.type), ["sheet"]);
  events.length = 0;
  fire("updateActor", { id: "someone-else" });
  await sleep(40);
  assert.deepEqual(events, []);
});

test("only this user's rolls reach the result strip, newest first, capped", async () => {
  const { bridge, events, fire } = started();
  const roll = (id, author, total) => ({ id, author: { id: author }, flavor: "Athletics", flags: { dnd5e: { roll: { type: "skill" } } },
    rolls: [{ total, formula: "1d20 + 2", dice: [{ faces: 20, results: [{ result: total - 2, active: true }, { result: 1, active: false }] }] }] });
  fire("createChatMessage", roll("a", "gm", 9));
  fire("createChatMessage", { id: "card", author: { id: "me" }, rolls: [] });
  for ( let i = 0; i < 12; i++ ) fire("createChatMessage", roll(`m${i}`, "me", 10 + i % 5));
  assert.equal(bridge.rolls.length, 10);
  assert.equal(bridge.rolls[0].id, "m11");
  const last = events.filter(e => e.type === "roll").at(-1);
  assert.equal(last.roll.total, 11);
  assert.equal(last.roll.dice, "d20: 9");
});

test("plainMessage copes with a bare message", () => {
  assert.deepEqual(plainMessage({}), { id: undefined, flavor: undefined, title: undefined, type: undefined, rolls: [] });
});

test("snapshot bridge is read-only", async () => {
  const bridge = new SnapshotBridge({ name: "Saved" });
  const events = [];
  bridge.subscribe(e => events.push(e));
  assert.equal(bridge.status, "snapshot");
  assert.equal((await bridge.act("rollSkill", { skill: "ath" })).ok, false);
  assert.equal(events[0].type, "toast");
});

test("same-user guard: a desktop change is seen here as someone else's, everything else is untouched", () => {
  const users = [{ id: "me" }, { id: "p2" }, { id: "gm1", isGM: true, active: false }, { id: "gm2", isGM: true, active: true }];
  assert.equal(standIn(users, "me"), "gm2");
  assert.equal(standIn([{ id: "me" }, { id: "p2" }], "me"), "p2");
  assert.equal(standIn([{ id: "me" }], "me"), null);
  const mine = { type: "Actor", action: "update", userId: "me", result: [{}] };
  assert.deepEqual(relabel(mine, "me", "gm2"), { ...mine, userId: "gm2" });
  assert.equal(mine.userId, "me");
  const theirs = { type: "Actor", userId: "p2" };
  assert.equal(relabel(theirs, "me", "gm2"), theirs);
  const chat = { type: "ChatMessage", userId: "me" };
  assert.equal(relabel(chat, "me", "gm2"), chat);
  assert.equal(relabel(mine, "me", null), mine);

  const seen = [];
  const handlers = { modifyDocument: [r => seen.push(r.userId)] };
  const socket = { listeners: n => [...(handlers[n] ?? [])], off: n => { handlers[n] = []; }, on: (n, fn) => handlers[n].push(fn) };
  assert.equal(installGuard({ socket, getUsers: () => users, userId: "me" }), true);
  handlers.modifyDocument[0]({ type: "Item", userId: "me" });
  handlers.modifyDocument[0]({ type: "Item", userId: "p2" });
  assert.deepEqual(seen, ["gm2", "p2"]);
  assert.equal(installGuard({ socket: { listeners: () => [] }, getUsers: () => users, userId: "me" }), false);
});

test("same-user guard: a token's own actor counts as a character, and a GM login treats every desktop change as someone else's", () => {
  const delta = { type: "ActorDelta", action: "update", userId: "me" };
  assert.equal(relabel(delta, "me", "gm2").userId, "gm2");
  for ( const type of ["Combatant", "Combat", "Token", "Scene", "ChatMessage"] ) {
    const change = { type, userId: "me" };
    assert.equal(relabel(change, "me", "p2"), change);
    assert.equal(relabel(change, "me", "p2", true).userId, "p2");
    assert.equal(relabel({ type, userId: "p3" }, "me", "p2", true).userId, "p3");
  }
  const seen = [];
  const handlers = { modifyDocument: [r => seen.push(r.userId)] };
  const socket = { listeners: n => [...(handlers[n] ?? [])], off: n => { handlers[n] = []; }, on: (n, fn) => handlers[n].push(fn) };
  installGuard({ socket, getUsers: () => [{ id: "me", isGM: true }, { id: "p2" }], userId: "me", every: true });
  handlers.modifyDocument[0]({ type: "Combatant", userId: "me" });
  assert.deepEqual(seen, ["p2"]);
});

test("a GM login leaves dnd5e's update of the world's data to the desktop", () => {
  // dnd5e's own question, as its ready hook asks it (5.3.3): true means "this client migrates the world now".
  const dnd5eWouldMigrate = ({ system, world, settings }) => {
    const cv = settings.get("dnd5e", "systemMigrationVersion") || world.flags.dnd5e?.version;
    if ( !cv ) return true;
    return newerThan(system.flags.needsMigrationVersion, cv);
  };
  const newerThan = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;
  const game = (done, more = {}) => ({ user: { isGM: true }, system: { id: "dnd5e", version: "5.3.3", flags: { needsMigrationVersion: "5.3.0" } },
    world: { flags: {} }, settings: { get: () => done }, ...more });

  const stale = game("5.0.0");
  assert.equal(dnd5eWouldMigrate(stale), true);
  assert.equal(leaveMigration(stale), true);
  assert.equal(dnd5eWouldMigrate(stale), false);

  const current = game("5.3.3");
  assert.equal(leaveMigration(current), false);
  assert.equal(dnd5eWouldMigrate(current), false);

  // Never stamped (a new world): held back as well, with nothing to tell the GM.
  const never = game("");
  assert.equal(dnd5eWouldMigrate(never), true);
  assert.equal(leaveMigration(never), false);
  assert.equal(dnd5eWouldMigrate(never), false);
  const legacy = game("", { world: { flags: { dnd5e: { version: "5.3.1" } } } });
  assert.equal(leaveMigration(legacy), false);
  assert.equal(dnd5eWouldMigrate(legacy), false);

  // A player is never asked, another system is left alone, and a setting that does not exist is no reason to fail.
  const player = game("5.0.0", { user: { isGM: false } });
  assert.equal(leaveMigration(player), false);
  assert.equal(player.system.flags.needsMigrationVersion, "5.3.0");
  const other = game("1.0.0", { system: { id: "pf2e", version: "7", flags: { needsMigrationVersion: "9" } } });
  assert.equal(leaveMigration(other), false);
  assert.equal(other.system.flags.needsMigrationVersion, "9");
  const odd = game("", { settings: { get: () => { throw new Error("not registered"); } } });
  assert.equal(leaveMigration(odd), false);
  assert.equal(odd.system.flags.needsMigrationVersion, "0");
  assert.equal(leaveMigration({}), false);
});

test("two changes sent close together are applied one after the other, not over each other", async () => {
  const { bridge, actor } = started({ concentrating: false });
  // A slow connection: each write lands 20 ms after it was sent.
  actor.update = async changes => {
    await sleep(20);
    actor.system.attributes.hp.value = changes["system.attributes.hp.value"];
    actor.system.attributes.hp.temp = changes["system.attributes.hp.temp"] ?? 0;
  };
  actor.system.attributes.hp.value = 30;
  actor.system.attributes.hp.temp = 0;
  const [a, b] = await Promise.all([
    bridge.act("applyHp", { mode: "damage", amount: 3 }),
    bridge.act("applyHp", { mode: "damage", amount: 5 })
  ]);
  assert.ok(a.ok && b.ok);
  assert.equal(actor.system.attributes.hp.value, 22);
});

test("a failed change does not hold up the next one", async () => {
  const { bridge, actor } = started({ concentrating: false });
  let fail = true;
  actor.update = async changes => {
    await sleep(5);
    if ( fail ) { fail = false; throw new Error("The game refused the change."); }
    actor.system.attributes.hp.value = changes["system.attributes.hp.value"];
  };
  actor.system.attributes.hp.value = 30;
  actor.system.attributes.hp.temp = 0;
  const [a, b] = await Promise.all([
    bridge.act("applyHp", { mode: "damage", amount: 3 }),
    bridge.act("applyHp", { mode: "damage", amount: 5 })
  ]);
  assert.equal(a.ok, false);
  assert.equal(b.ok, true);
  assert.equal(actor.system.attributes.hp.value, 25);
});

test("the same change sent twice is applied twice, in order", async () => {
  const { bridge, actor } = started({ concentrating: false });
  actor.update = async changes => { await sleep(10); actor.system.attributes.hp.value = changes["system.attributes.hp.value"]; };
  actor.system.attributes.hp.value = 30;
  actor.system.attributes.hp.temp = 0;
  const done = await Promise.all([bridge.act("applyHp", { mode: "damage", amount: 3 }), bridge.act("applyHp", { mode: "damage", amount: 3 })]);
  assert.ok(done.every(r => r.ok));
  assert.equal(actor.system.attributes.hp.value, 24);
});

test("switching character waits for changes already sent, so they land on the character they were meant for", async () => {
  const { bridge, env } = started({ concentrating: false });
  const a = env.getActor();
  const b = { ...a, system: structuredClone(a.system), update: async () => {} };
  let current = a;
  env.getActor = () => current;
  env.chooseCharacter = () => { current = b; };
  a.update = async changes => { await sleep(15); a.system.attributes.hp.value = changes["system.attributes.hp.value"]; };
  a.system.attributes.hp.value = 30;
  a.system.attributes.hp.temp = 0;
  b.system.attributes.hp.value = 30;
  b.system.attributes.hp.temp = 0;
  b.update = async changes => { b.system.attributes.hp.value = changes["system.attributes.hp.value"]; };
  await Promise.all([
    bridge.act("applyHp", { mode: "damage", amount: 3 }),
    bridge.act("applyHp", { mode: "damage", amount: 5 }),
    bridge.act("chooseCharacter", { actorId: "b" })
  ]);
  assert.equal(a.system.attributes.hp.value, 22);
  assert.equal(b.system.attributes.hp.value, 30);
  assert.equal(current, b);
});

test("pips and steppers send a step, applied to the live count: two quick taps spend two", async () => {
  const { bridge, actor } = started();
  const slot = actor.system.spells.spell1;
  slot.value = 4;
  slot.max = 4;
  actor.update = async changes => { await sleep(10); for ( const [k, v] of Object.entries(changes) ) if ( k === "system.spells.spell1.value" ) slot.value = v; };
  await Promise.all([bridge.act("setSlots", { key: "spell1", delta: -1 }), bridge.act("setSlots", { key: "spell1", delta: -1 })]);
  assert.equal(slot.value, 2);
  await bridge.act("setSlots", { key: "spell1", delta: 5 });
  assert.equal(slot.value, 4, "never above the maximum");

  const potion = actor.items.get("potion");
  potion.system.quantity = 3;
  potion.update = async changes => { await sleep(10); potion.system.quantity = changes["system.quantity"]; };
  await Promise.all([bridge.act("setItemQuantity", { itemId: "potion", delta: -1 }), bridge.act("setItemQuantity", { itemId: "potion", delta: -1 })]);
  assert.equal(potion.system.quantity, 1);

  const channel = actor.items.get("channel");
  const max = Number(channel.system.uses.max);
  channel.system.uses.value = max;
  channel.update = async changes => { await sleep(10); channel.system.uses.value = changes["system.uses.value"]; };
  await Promise.all([bridge.act("setItemUses", { itemId: "channel", delta: -1 }), bridge.act("setItemUses", { itemId: "channel", delta: -1 })]);
  assert.equal(channel.system.uses.value, Math.max(0, max - 2));
});

test("Foundry's too-small-window complaint is recognised by its key and by its translated text, and nothing else is", () => {
  const en = "Foundry Virtual Tabletop requires a usable window dimensions of {reqWidth}px by {reqHeight}px or greater. The current dimensions of this window are {curWidth}px by {curHeight}px. Reduce the zoom.";
  const de = "Foundry braucht mindestens {reqWidth} mal {reqHeight} Bildpunkte. Dein Fenster hat nur {curWidth} mal {curHeight}.";
  const i18n = template => ({ localize: key => key === "ERROR.RESOLUTION.Scale" ? template : key });
  const filled = t => t.replace("{reqWidth}", 1024).replace("{reqHeight}", 768).replace("{curWidth}", 390).replace("{curHeight}", 480);
  for ( const key of ["ERROR.RESOLUTION.Scale", "ERROR.RESOLUTION.Window", "ERROR.RESOLUTION.Screen"] ) assert.equal(isSizeComplaint(key, filled(en), i18n(en)), true, key);
  assert.equal(isSizeComplaint(filled(de), filled(de), i18n(de)), true, "ready text in another language");
  assert.equal(isSizeComplaint("DND5E.SpellCastNoSlots", "You have no available 1st level spell slots.", i18n(en)), false);
  assert.equal(isSizeComplaint("Something failed", "Something failed", i18n("ERROR.RESOLUTION.Scale")), false, "no translation: nothing is swallowed");
  assert.equal(isSizeComplaint("x", "x", i18n("{a}{b}")), false, "a template with no words matches nothing");
});

test("a roll only the GM may see reaches the sheet with no numbers", () => {
  const { bridge, events, fire } = started();
  const blind = { id: "b1", author: { id: "me" }, flavor: "Stealth", blind: true, isContentVisible: false, flags: { dnd5e: { roll: { type: "skill" } } },
    rolls: [{ total: 17, formula: "1d20 + 5", dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] };
  assert.deepEqual(plainMessage(blind), { id: "b1", flavor: "Stealth", title: undefined, type: "skill", hidden: true, rolls: [] });
  fire("createChatMessage", blind);
  const { roll } = events.filter(e => e.type === "roll").at(-1);
  assert.equal(roll.hidden, true);
  assert.equal(roll.total, "?");
  assert.equal(roll.label, "Stealth");
  assert.ok(!JSON.stringify(bridge.rolls).includes("17") && !JSON.stringify(bridge.rolls).includes("12") && !JSON.stringify(bridge.rolls).includes("1d20"));
  // Without Foundry's own answer (an older core), the blind flag decides. A whisper the user may read is shown.
  assert.equal(plainMessage({ ...blind, isContentVisible: undefined }).hidden, true);
  assert.equal(plainMessage({ ...blind, blind: false, isContentVisible: true }).rolls[0].total, 17);
});

test("the roll box: dnd5e's roll window reaches the sheet as data, and its answers go back without counting as new actions", async () => {
  const { bridge, env, events, named } = started();
  const sent = [];
  // Before the page's window watcher is in place there is nothing to answer.
  assert.deepEqual(await bridge.act("promptSet", { id: "w1", values: {} }), { ok: true, data: false });
  assert.equal((await bridge.act("promptPress", { id: "w1", action: "normal" })).ok, false);
  env.prompt = {
    set: args => { sent.push(["set", args]); return true; },
    press: args => { sent.push(["press", args]); if ( args.action === "gone" ) throw new Error("That roll is no longer waiting."); return true; },
    cancel: args => { sent.push(["cancel", args]); return true; }
  };
  const prompt = { id: "w1", title: "Skill check", rolls: [], fields: [], buttons: [{ action: "normal", label: "Normal", primary: true }] };
  bridge.setPrompt(prompt);
  assert.deepEqual(bridge.prompt, prompt);
  assert.deepEqual(events.at(-1), { type: "prompt", prompt });
  assert.deepEqual(await bridge.act("promptSet", { id: "w1", values: { "roll.0.situational": "2" } }), { ok: true, data: true });
  assert.deepEqual(await bridge.act("promptPress", { id: "w1", action: "advantage", values: { "roll.0.situational": "2" } }), { ok: true, data: true });
  assert.deepEqual(await bridge.act("promptCancel", { id: "w1" }), { ok: true, data: true });
  const refused = await bridge.act("promptPress", { id: "w1", action: "gone" });
  assert.deepEqual(refused, { ok: false, error: "That roll is no longer waiting." });
  assert.deepEqual(events.at(-1), { type: "toast", message: "That roll is no longer waiting.", level: "error" });
  assert.deepEqual(sent.map(s => s[0]), ["set", "press", "cancel", "press"]);
  assert.deepEqual(sent[1][1], { id: "w1", action: "advantage", values: { "roll.0.situational": "2" } });
  // The roll they answer is already running (and bracketed): answering it starts nothing new.
  assert.deepEqual(named("actionStart"), []);
  bridge.setPrompt(null);
  assert.equal(bridge.prompt, null);
  assert.deepEqual(events.at(-1), { type: "prompt", prompt: null });
});

test("a roll sent from this client is marked as its own; the same user's roll from the desktop is not", () => {
  const { bridge, events, fire } = started();
  const roll = (id, total, die) => ({ id, author: { id: "me" }, flavor: "Athletics", flags: { dnd5e: { roll: { type: "skill" } } },
    rolls: [{ total, formula: "1d20 + 2", dice: [{ faces: 20, results: [{ result: die, active: true }] }] }] });
  const own = () => events.filter(e => e.type === "roll").map(e => [e.roll.id, e.own]);
  // Foundry runs preCreate on the sending client only (the message has no id yet), then create everywhere.
  fire("preCreateChatMessage", roll(null, 14, 12));
  fire("createChatMessage", roll("a", 14, 12));
  // From the desktop: create only.
  fire("createChatMessage", roll("b", 9, 7));
  // The very same numbers rolled at the desktop afterwards are still not this client's: each sent roll counts once.
  fire("createChatMessage", roll("c", 14, 12));
  // A card with no roll sent from here (an item's use card) is nothing to match, and matches nothing.
  fire("preCreateChatMessage", { author: { id: "me" }, rolls: [] });
  fire("createChatMessage", roll("d", 5, 3));
  assert.deepEqual(own(), [["a", true], ["b", false], ["c", false], ["d", false]]);
  // Two sent close together come back in either order.
  fire("preCreateChatMessage", roll(null, 20, 18));
  fire("preCreateChatMessage", roll(null, 3, 1));
  fire("createChatMessage", roll("f", 3, 1));
  fire("createChatMessage", roll("e", 20, 18));
  assert.deepEqual(own().slice(4), [["f", true], ["e", true]]);
  assert.equal(rollPrint({ rolls: [] }), "");
  assert.equal(rollPrint(roll("x", 14, 12)), rollPrint(roll(null, 14, 12)));
  assert.notEqual(rollPrint(roll("x", 14, 12)), rollPrint(roll("x", 14, 11)));
  // The roll as Foundry stores it (text, dice inside "terms") gives the same print as the roll object.
  const stored = JSON.stringify({ class: "D20Roll", formula: "1d20 + 2", total: 14, terms: [
    { class: "D20Die", number: 1, faces: 20, results: [{ result: 12, active: true }] }, { class: "OperatorTerm", operator: "+" }, { class: "NumericTerm", number: 2 }] });
  assert.equal(rollPrint({ rolls: [stored] }), rollPrint(roll("x", 14, 12)));
});

test("the encounter reaches the sheet when it starts, follows a burst of changes with one update, and ends", async () => {
  const w = world();
  let combat = null;
  w.env.getCombat = () => combat;
  w.env.encounterOptions = () => ({ isGM: false, observer: 2, defeatedStatus: "dead" });
  const bridge = new LiveBridge(w.env, { debounceMs: 10 });
  const events = [];
  bridge.subscribe(e => { if ( e.type === "encounter" ) events.push(e.encounter); });
  bridge.start();
  assert.equal(bridge.encounter, null);
  assert.deepEqual(events, []); // nothing to tell: there was no encounter and there still is none
  const goblin = { id: "g", name: "Goblin", initiative: null, isOwner: false, visible: true, permission: 0, actor: { system: { attributes: { hp: { value: 7, max: 7 } } }, temporaryEffects: [] } };
  const hero = { id: "h", name: "Akra", initiative: null, isOwner: true, visible: true, permission: 3, actor: w.actor };
  combat = { id: "cb", round: 0, turn: null, active: true, turns: [goblin, hero] };
  w.fire("createCombat", combat);
  w.fire("createCombatant", goblin);
  w.fire("createCombatant", hero);
  await sleep(30);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].combatants.map(c => [c.name, c.initiative, !!c.hp]), [["Goblin", "", false], ["Akra", "", true]]);
  assert.equal(events[0].started, false);
  // A hook that changes nothing the page shows tells the sheet nothing.
  w.fire("updateCombatant", goblin);
  await sleep(30);
  assert.equal(events.length, 1);
  // The fight starts; the goblin (not this user's) is hurt, which the player does not see, and falls prone, which they do.
  Object.assign(combat, { round: 1, turn: 0 });
  goblin.initiative = 17; hero.initiative = 12;
  goblin.actor.system.attributes.hp.value = 2;
  goblin.actor.temporaryEffects = [{ name: "Prone", statuses: new Set(["prone"]) }];
  w.fire("updateCombat", combat);
  w.fire("combatTurnChange", combat);
  w.fire("updateActor", goblin.actor);
  await sleep(30);
  assert.equal(events.length, 2);
  assert.deepEqual([events[1].round, events[1].turn, events[1].combatants[0].conditions.join(), events[1].combatants[0].hp], [1, 0, "Prone", null]);
  assert.deepEqual(bridge.encounter, events[1]);
  combat = null;
  w.fire("deleteCombat", {});
  await sleep(30);
  assert.equal(events.at(-1), null);
  assert.equal(bridge.encounter, null);
});

test("a login with no character says so on the sheet data; a GM is told apart from a player", () => {
  const w = world();
  w.env.getActor = () => null;
  w.env.isGM = true;
  w.env.userName = "Gamemaster";
  const bridge = new LiveBridge(w.env, { debounceMs: 10 });
  bridge.start();
  assert.deepEqual([bridge.sheet.noCharacter, bridge.sheet.gm, bridge.sheet.userName], [true, true, "Gamemaster"]);
  const withOne = started();
  assert.equal(withOne.bridge.sheet.noCharacter, undefined);
});

test("a GM login on the phone stands down: it is never the active GM, and another GM still is", () => {
  // Foundry's own shape: getters on the prototypes, the designated user chosen among those who qualify.
  class User { constructor(id, isGM, active) { Object.assign(this, { id, isGM, active }); } get isActiveGM() { return this === users.activeGM; } }
  class Users extends Array {
    get activeGM() { return this.getDesignatedUser(u => u.active && u.isGM); }
    getDesignatedUser(condition) { return this.filter(condition)[0] ?? null; }
  }
  const me = new User("me", true, true);
  const player = new User("p", false, true);
  const users = Users.from([me, player]);
  assert.equal(me.isActiveGM, true);
  assert.equal(standDownGM({ user: me, users }), true);
  assert.equal(me.isActiveGM, false);
  assert.equal(users.activeGM, null);
  const other = new User("gm2", true, true);
  users.push(other);
  assert.equal(users.activeGM, other);
  assert.equal(other.isActiveGM, true);
  other.active = false;
  assert.equal(users.activeGM, null);
  // A player has no such duties and is left exactly as Foundry made them.
  const players = Users.from([player, new User("gm", true, true)]);
  assert.equal(standDownGM({ user: player, users: players }), false);
  assert.equal(players.activeGM.id, "gm");
  assert.equal(Object.getOwnPropertyDescriptor(player, "isActiveGM"), undefined);
});
