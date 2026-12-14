import test from "node:test";
import assert from "node:assert/strict";
import { buildPages } from "../web/model/sheet.mjs";
import { signed, ordinal, escapeHtml, clampInt } from "../web/model/format.mjs";
import { summariseMessage } from "../web/model/rolls.mjs";
import { extractSheet } from "../web/bridge/extract.mjs";
import { fakeActor, fakeEnv } from "./fixtures/fake-actor.mjs";

const raw = () => extractSheet(fakeActor(), fakeEnv());
const page = (model, id) => model.pages.find(p => p.id === id);

test("format helpers", () => {
  assert.equal(signed(3), "+3");
  assert.equal(signed(-1), "-1");
  assert.equal(signed(0), "+0");
  assert.equal(signed(undefined), "+0");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"]);
  assert.equal(escapeHtml(`<b a="1">&'`), "&lt;b a=&quot;1&quot;&gt;&amp;&#39;");
  assert.equal(clampInt("7", 0, 5), 5);
  assert.equal(clampInt("x", 0, 5), 0);
});

test("pages come in the agreed order", () => {
  assert.deepEqual(buildPages(raw()).pages.map(p => p.id),
    ["abilities", "skills", "actions", "spells", "inventory", "features", "more"]);
});

test("header", () => {
  const { header } = buildPages(raw());
  assert.equal(header.name, "Akra Stonehammer");
  assert.equal(header.subtitle, "Hill Dwarf Cleric 5");
  assert.deepEqual(header.hp, { value: 31, max: 38, temp: 5 });
  assert.equal(header.init, "-1");
  assert.deepEqual(header.conditions, []);
  assert.deepEqual(header.concentration, ["Bless"]);
  assert.equal(header.down, false);
});

test("abilities page shows signed modifiers and saves, and death saves only at 0 HP", () => {
  const p = page(buildPages(raw()), "abilities");
  assert.deepEqual(p.abilities[4], { key: "wis", label: "Wisdom", abbr: "WIS", value: 17, mod: "+3", save: "+6", proficient: true });
  assert.ok(p.stats.some(s => (s.label === "Passive Perception") && (s.value === "13")));
  assert.equal(p.death.show, false);
  const down = raw(); down.hp.value = 0;
  assert.equal(page(buildPages(down), "abilities").death.show, true);
});

test("actions are grouped by action, bonus action, reaction, other; consumables and spells stay off the page", () => {
  const p = page(buildPages(raw()), "actions");
  assert.deepEqual(p.groups.map(g => g.id), ["action"]);
  assert.deepEqual(p.groups[0].items.map(i => i.name), ["Mace", "Channel Divinity"]);
  const mace = p.groups[0].items[0];
  assert.equal(mace.toHit, "+5");
  assert.equal(mace.primaryActivityId, "maceAtk");
  assert.equal(mace.activities[0].canAttack, true);
});

test("spells: cantrips first, only castable spells, slots attached to their level", () => {
  const p = page(buildPages(raw()), "spells");
  assert.deepEqual(p.levels.map(l => l.title), ["Cantrips", "1st level", "2nd level", "3rd level"]);
  assert.deepEqual(p.levels[0].spells.map(s => s.name), ["Sacred Flame"]);
  assert.deepEqual(p.levels[1].spells.map(s => s.name), ["Healing Word", "Bless", "Guiding Bolt"]);
  assert.deepEqual(p.levels[1].slot, { key: "spell1", value: 3, max: 4 });
  assert.equal(p.levels[0].slot, null);
  assert.equal(p.dc, 14);
  assert.equal(p.attack, "+6");
  assert.match(p.levels[1].spells[1].meta, /Concentration/);
});

test("a character with no spells and no slots has no spells page", () => {
  const r = raw();
  r.items = r.items.filter(i => i.type !== "spell");
  r.slots = [];
  assert.deepEqual(buildPages(r).pages.map(p => p.id), ["abilities", "skills", "actions", "inventory", "features", "more"]);
});

test("inventory groups by type and features by origin", () => {
  const model = buildPages(raw());
  assert.deepEqual(page(model, "inventory").groups.map(g => [g.title, g.items.map(i => i.name)]), [
    ["Weapons", ["Mace"]], ["Equipment", ["Shield"]], ["Consumables", ["Potion of Healing"]], ["Loot", ["Hempen Rope"]]]);
  assert.deepEqual(page(model, "inventory").currency.find(c => c.key === "gp"), { key: "gp", value: 47 });
  assert.deepEqual(page(model, "features").groups.map(g => [g.title, g.items.map(i => i.name)]), [
    ["Class features", ["Channel Divinity"]], ["Feats", ["War Caster"]]]);
});

test("with a roll automation module only Use is offered", () => {
  const r = raw(); r.automation = true;
  const mace = page(buildPages(r), "actions").groups[0].items[0];
  assert.equal(mace.activities[0].canAttack, false);
  assert.equal(mace.activities[0].canDamage, false);
  assert.equal(mace.canUse, true);
});

test("an empty sheet still builds", () => {
  for ( const input of [undefined, null, {}, extractSheet({})] ) {
    const model = buildPages(input);
    assert.equal(model.header.name, "No character");
    assert.deepEqual(model.pages.map(p => p.id), ["abilities", "skills", "actions", "inventory", "features", "more"]);
  }
});

test("roll summaries", () => {
  assert.equal(summariseMessage({ id: "m", rolls: [] }), null);
  assert.equal(summariseMessage(null), null);
  const check = summariseMessage({ id: "m1", flavor: "<b>Athletics</b> Check", type: "skill",
    rolls: [{ total: 17, formula: "1d20 + 7", dice: [{ faces: 20, results: [10] }] }] });
  assert.deepEqual(check, { id: "m1", label: "Athletics Check", total: 17, formula: "1d20 + 7", dice: "d20: 10", kind: "check", crit: false, fumble: false });
  assert.equal(summariseMessage({ type: "attack", rolls: [{ total: 25, formula: "1d20 + 5", dice: [{ faces: 20, results: [20] }] }] }).crit, true);
  assert.equal(summariseMessage({ type: "attack", rolls: [{ total: 6, formula: "1d20 + 5", dice: [{ faces: 20, results: [1] }] }] }).fumble, true);
  const dmg = summariseMessage({ type: "damage", rolls: [{ total: 7, formula: "1d8 + 3", dice: [{ faces: 8, results: [4] }] },
    { total: 5, formula: "2d6", dice: [{ faces: 6, results: [2, 3] }] }] });
  assert.equal(dmg.total, 12);
  assert.equal(dmg.kind, "damage");
  assert.equal(dmg.formula, "1d8 + 3 + 2d6");
});

test("a to-hit number shows on weapons, not on pack items that can also be swung", () => {
  const sheet = raw();
  const weapon = sheet.items.find(i => i.type === "weapon");
  assert.ok(weapon?.toHit, "the fixture's weapon has a to-hit");
  sheet.items.push({ ...weapon, id: "torch", name: "Torch", type: "consumable", toHit: "-1", uses: { value: 1, max: 1 } });
  const rows = buildPages(sheet).pages.flatMap(p => (p.groups ?? []).flatMap(g => g.items ?? []));
  assert.equal(rows.find(r => r.id === weapon.id).toHit, weapon.toHit);
  assert.equal(rows.find(r => r.id === "torch").toHit, "");
});
