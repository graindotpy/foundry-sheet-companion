import test from "node:test";
import assert from "node:assert/strict";
import { extractSheet, list } from "../web/bridge/extract.mjs";
import { fakeActor, fakeEnv } from "./fixtures/fake-actor.mjs";

test("list() handles arrays, collections, maps, sets and objects", () => {
  assert.deepEqual(list([1, 2]), [1, 2]);
  assert.deepEqual(list({ contents: [3] }), [3]);
  assert.deepEqual(list(new Map([["a", 4]])), [4]);
  assert.deepEqual(list(new Set([5])), [5]);
  assert.deepEqual(list({ a: 6 }), [6]);
  assert.deepEqual(list(null), []);
});

test("a full character: dnd5e's own derived values are carried over, not recalculated", () => {
  const raw = extractSheet(fakeActor(), fakeEnv());
  assert.equal(raw.name, "Akra Stonehammer");
  assert.deepEqual(raw.hp, { value: 31, max: 38, temp: 5 });
  assert.equal(raw.ac, 18);
  assert.equal(raw.init, -1);
  assert.equal(raw.speed, "25 ft");
  assert.deepEqual(raw.abilities.map(a => a.key), ["str", "dex", "con", "int", "wis", "cha"]);
  assert.deepEqual(raw.abilities.find(a => a.key === "wis"), { key: "wis", label: "Wisdom", abbr: "WIS", value: 17, mod: 3, save: 6, proficient: true });
  assert.deepEqual(raw.skills.find(s => s.key === "ins"), { key: "ins", label: "Insight", ability: "WIS", total: 6, passive: 16, proficient: 1 });
  assert.equal(raw.skills[0].label, "Acrobatics");
  assert.deepEqual(raw.tools, [{ key: "herb", label: "Herbalism Kit", ability: "WIS", total: 6, proficient: 1 }]);
  assert.deepEqual(raw.slots.map(s => [s.key, s.value, s.max]), [["spell1", 3, 4], ["spell2", 3, 3], ["spell3", 2, 2]]);
  assert.deepEqual(raw.hitDice, [{ denom: "d8", value: 4 }]);
  assert.deepEqual(raw.classes, [{ name: "Cleric", levels: 5 }]);
  assert.deepEqual(raw.conditions.map(c => c.name), ["Bless"]);
  assert.deepEqual(raw.concentration, ["Bless"]);
  assert.deepEqual(raw.spellcasting, { dc: 14, attack: 6, ability: "WIS" });
  assert.deepEqual(raw.languages, ["Common", "Dwarvish"]);
  assert.equal(raw.automation, false);
  const mace = raw.items.find(i => i.id === "mace");
  assert.equal(mace.toHit, "+5");
  assert.equal(mace.damage, "1d6 + 2 bludgeoning");
  assert.equal(mace.activation, "action");
  assert.deepEqual(mace.activities[0], { id: "maceAtk", name: "", type: "attack", activation: "action", toHit: "+5",
    damage: "1d6 + 2 Bludgeoning", save: "", canAttack: true, canDamage: true, canUse: true });
  assert.deepEqual(raw.items.find(i => i.id === "channel").uses, { value: 1, max: 2 });
  assert.equal(raw.items.find(i => i.id === "bless").concentration, true);
  assert.doesNotThrow(() => JSON.stringify(raw));
});

test("an empty or broken actor gives an empty sheet instead of throwing", () => {
  for ( const actor of [undefined, null, {}, { system: {} }, { items: [{}], system: { abilities: { str: null }, spells: { spell1: null } } }] ) {
    const raw = extractSheet(actor);
    assert.equal(raw.v, 1);
    assert.deepEqual(raw.items, []);
    assert.deepEqual(raw.slots, []);
    assert.deepEqual(raw.hp, { value: 0, max: 0, temp: 0 });
  }
});

test("an item with no activities, and an older dnd5e spell with preparation.mode, still appear", () => {
  const raw = extractSheet({ items: [
    { id: "a", name: "Odd Thing", type: "loot", system: {} },
    { id: "b", name: "Old Spell", type: "spell", system: { level: 2, preparation: { mode: "always", prepared: false } } },
    { id: "c", name: "Old Pact", type: "spell", system: { level: 1, preparation: { mode: "pact", prepared: false } } }
  ] });
  assert.deepEqual(raw.items.map(i => i.name), ["Odd Thing", "Old Spell", "Old Pact"]);
  assert.deepEqual(raw.items[0].activities, []);
  assert.equal(raw.items[1].prepared, 2);
  assert.equal(raw.items[1].method, "spell");
  assert.equal(raw.items[2].method, "pact");
});

test("roll automation modules are flagged", () => {
  assert.equal(extractSheet({}, { modules: ["dice-so-nice", "midi-qol"] }).automation, true);
});
