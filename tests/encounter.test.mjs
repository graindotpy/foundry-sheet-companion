import test from "node:test";
import assert from "node:assert/strict";
import { pickCombat, extractEncounter } from "../web/bridge/extract-encounter.mjs";

const actor = (hp, effects = []) => ({ system: { attributes: { hp } }, temporaryEffects: effects });
const effect = (name, ...statuses) => ({ name, statuses: new Set(statuses) });
/** A combat as a player sees it: their own hero, an ally they may observe, a goblin, and a hidden assassin. */
function combat({ turn = 1, round = 2 } = {}) {
  const turns = [
    { id: "c1", name: "Goblin", initiative: 18, hidden: false, isOwner: false, visible: true, permission: 0, isDefeated: false,
      actor: actor({ value: 5, max: 7 }, [effect("Prone", "prone")]) },
    { id: "c2", name: "Akra", initiative: 15, hidden: false, isOwner: true, visible: true, permission: 3, isDefeated: false,
      actor: actor({ value: 31, max: 38, temp: 5 }, [effect("Bless"), effect("Concentrating", "concentrating")]) },
    { id: "c3", name: "Assassin", initiative: 12, hidden: true, isOwner: false, visible: false, permission: 0, isDefeated: false, actor: actor({ value: 40, max: 40 }) },
    { id: "c4", name: "Brother Odo", initiative: 9, hidden: false, isOwner: false, visible: true, permission: 2, isDefeated: false, actor: actor({ value: 0, max: 20 }, [effect("Dead", "dead")]) },
    { id: "c5", name: "Wolf", initiative: null, hidden: false, isOwner: false, visible: true, permission: 0, isDefeated: true, actor: null }
  ];
  return { id: "cb", round, turn, turns, active: true, scene: null };
}

test("no combat gives no encounter", () => {
  assert.equal(extractEncounter(null), null);
  assert.equal(pickCombat([]), null);
  assert.equal(pickCombat(null), null);
});

test("a player sees what Foundry's tracker would show them, in initiative order", () => {
  const e = extractEncounter(combat());
  assert.deepEqual([e.id, e.round, e.started], ["cb", 2, true]);
  assert.deepEqual(e.combatants.map(c => c.name), ["Goblin", "Akra", "Brother Odo", "Wolf"]); // the hidden one is left out
  assert.deepEqual(e.combatants.map(c => c.initiative), ["18", "15", "9", ""]);
  // Hit points only for an observer or better: their own hero and the ally, not the goblin.
  assert.deepEqual(e.combatants.map(c => c.hp), [null, { value: 31, max: 38, temp: 5 }, { value: 0, max: 20, temp: 0 }, null]);
  assert.deepEqual(e.combatants.map(c => c.mine), [false, true, false, false]);
  assert.deepEqual(e.combatants.map(c => c.active), [false, true, false, false]);
  assert.equal(e.turn, 1);
  assert.deepEqual(e.combatants[0].conditions, ["Prone"]);
  assert.deepEqual(e.combatants[1].conditions, ["Bless", "Concentrating"]);
  // Defeated by Foundry's own flag, or by an effect that carries the defeated status (which is not listed as a condition).
  assert.deepEqual(e.combatants.map(c => c.defeated), [false, false, true, true]);
  assert.deepEqual(e.combatants[2].conditions, []);
});

test("the current turn is still found when it belongs to a combatant this user can't see", () => {
  const e = extractEncounter(combat({ turn: 2 }));
  assert.equal(e.turn, -1);
  assert.ok(e.combatants.every(c => !c.active));
});

test("a GM sees everyone, hidden ones marked, all hit points, and nothing marked as theirs", () => {
  const c = combat();
  for ( const t of c.turns ) { t.isOwner = true; t.visible = true; }
  const e = extractEncounter(c, { isGM: true });
  assert.deepEqual(e.combatants.map(x => x.name), ["Goblin", "Akra", "Assassin", "Brother Odo", "Wolf"]);
  assert.deepEqual(e.combatants.map(x => x.hidden), [false, false, true, false, false]);
  assert.deepEqual(e.combatants.map(x => !!x.hp), [true, true, true, true, false]);
  assert.ok(e.combatants.every(x => !x.mine));
});

test("decimals show for everyone once one initiative has them; a combat not yet begun is not started", () => {
  const c = combat({ round: 0, turn: null });
  c.turns[0].initiative = 18.5;
  const e = extractEncounter(c);
  assert.deepEqual(e.combatants.map(x => x.initiative), ["18.50", "15.00", "9.00", ""]);
  assert.deepEqual([e.round, e.started, e.turn], [0, false, -1]);
});

test("unlinked tokens of one actor each keep their own hit points and conditions", () => {
  const twins = { id: "t", round: 1, turn: 0, active: true, turns: [
    { id: "a", name: "Goblin 1", initiative: 10, isOwner: true, visible: true, actor: actor({ value: 3, max: 7 }, [effect("Prone", "prone")]) },
    { id: "b", name: "Goblin 2", initiative: 10, isOwner: true, visible: true, actor: actor({ value: 7, max: 7 }) }] };
  const e = extractEncounter(twins, { isGM: true });
  assert.deepEqual(e.combatants.map(x => [x.name, x.hp.value, x.conditions.join()]), [["Goblin 1", 3, "Prone"], ["Goblin 2", 7, ""]]);
});

test("odd documents don't throw", () => {
  const e = extractEncounter({ combatants: [{}, null, { name: "X", actor: { system: {} } }], turn: 7 });
  assert.equal(e.combatants.length, 2);
  assert.deepEqual([e.round, e.started, e.turn], [0, false, -1]);
});

test("which combat: the active scene's, then one with no scene, then any active one; never an inactive one", () => {
  const a = { id: "a", active: true, scene: { active: false } };
  const b = { id: "b", active: true, scene: null };
  const c = { id: "c", active: true, scene: { active: true } };
  const d = { id: "d", active: false, scene: null };
  assert.equal(pickCombat([a, b, c, d]).id, "c");
  assert.equal(pickCombat([a, b, d]).id, "b");
  assert.equal(pickCombat([d, a]).id, "a");
  assert.equal(pickCombat([d]), null);
  assert.equal(pickCombat({ contents: [d, b] }).id, "b");
});
