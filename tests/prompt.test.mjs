import test from "node:test";
import assert from "node:assert/strict";
import { buildPrompt } from "../web/model/prompt.mjs";

/** dnd5e's attack roll window as the bridge reads it (bridge/prompts.mjs). */
const attack = () => ({
  id: "roll-configuration-7", title: "Attack Roll", subtitle: "Warhammer",
  rolls: [{ formula: "1d20 + 6", label: "Formula", fields: [{ name: "roll.0.situational", label: "", placeholder: "Situational Bonus", kind: "text", value: "" }] }],
  fields: [
    { name: "attackMode", label: "Attack Mode", placeholder: "", kind: "select", value: "oneHanded",
      options: [{ value: "oneHanded", label: "One-Handed" }, { value: "twoHanded", label: "Two-Handed" }] },
    { name: "rollMode", label: "Roll Mode", placeholder: "", kind: "select", value: "publicroll",
      options: [{ value: "publicroll", label: "Public Roll" }, { value: "gmroll", label: "Private GM Roll" }, { value: "blindroll", label: "Blind GM Roll" }, { value: "selfroll", label: "Self Roll" }] }
  ],
  buttons: [{ action: "advantage", label: "Advantage", primary: false }, { action: "normal", label: "Normal", primary: true }, { action: "disadvantage", label: "Disadvantage", primary: false }]
});

test("no roll window, or one with nothing to press, gives no roll box", () => {
  assert.equal(buildPrompt(null), null);
  assert.equal(buildPrompt({ id: "x", buttons: [] }), null);
  assert.equal(buildPrompt({ id: "x" }), null);
});

test("an attack roll: the formula, a bonus field in plain words, short choices as buttons, who sees it on one line", () => {
  const view = buildPrompt(attack());
  assert.equal(view.id, "roll-configuration-7");
  assert.equal(view.title, "Attack Roll");
  assert.equal(view.subtitle, "Warhammer");
  assert.deepEqual(view.rolls.map(r => [r.formula, r.label]), [["1d20 + 6", ""]]);
  const bonus = view.rolls[0].fields[0];
  assert.deepEqual([bonus.kind, bonus.label, bonus.name], ["text", "Situational bonus", "roll.0.situational"]);
  const [mode, who] = view.fields;
  assert.equal(mode.kind, "choice");
  assert.deepEqual(mode.options.map(o => o.label), ["One-Handed", "Two-Handed"]);
  assert.deepEqual([who.kind, who.inline, who.label], ["select", true, "Who sees it"]);
  assert.deepEqual(who.options.map(o => o.label), ["Everyone", "GM and me", "GM only", "Only me"]);
  assert.deepEqual(who.options.map(o => o.value), ["publicroll", "gmroll", "blindroll", "selfroll"]);
});

test("the answers keep dnd5e's own names and order; the usual one is marked, the kind and harsh ones are coloured", () => {
  const view = buildPrompt(attack());
  assert.deepEqual(view.buttons.map(b => [b.action, b.label, b.primary, b.tone]),
    [["advantage", "Advantage", false, "mend"], ["normal", "Normal", true, ""], ["disadvantage", "Disadvantage", false, "harm"]]);
  // With nothing marked by dnd5e, "normal" (or "roll") is the usual answer, else the last one.
  const raw = attack();
  raw.buttons.forEach(b => { b.primary = false; });
  assert.equal(buildPrompt(raw).buttons.find(b => b.primary).action, "normal");
  assert.equal(buildPrompt({ id: "x", buttons: [{ action: "critical", label: "Critical Hit" }, { action: "other", label: "Other" }] }).buttons.find(b => b.primary).action, "other");
});

test("a damage roll: one line per formula with its damage type, long lists stay lists, a tick box is a switch", () => {
  const view = buildPrompt({
    id: "d1", title: "Damage Roll", subtitle: "",
    rolls: [
      { formula: "1d8 + 3", label: "Bludgeoning", fields: [{ name: "roll.0.situational", kind: "text", value: "1d4", label: "", placeholder: "Situational Bonus" }] },
      { formula: "2d6", label: "", fields: [
        { name: "roll.1.damageType", kind: "select", value: "fire", label: "", placeholder: "",
          options: ["acid", "cold", "fire", "lightning", "thunder"].map(v => ({ value: v, label: v })) },
        { name: "roll.1.situational", kind: "text", value: "", label: "", placeholder: "Situational Bonus" }] }
    ],
    fields: [{ name: "ammunition", kind: "select", value: "", label: "Ammunition", placeholder: "", options: [{ value: "", label: "" }, { value: "a1", label: "Arrows of Considerable Length" }] },
      { name: "flag", kind: "checkbox", value: true, label: "Great Weapon Master", placeholder: "" }],
    buttons: [{ action: "critical", label: "Critical Hit", primary: false }, { action: "normal", label: "Normal", primary: true }]
  });
  assert.deepEqual(view.rolls.map(r => r.label), ["Bludgeoning", ""]);
  assert.equal(view.rolls[0].fields[0].value, "1d4");
  assert.equal(view.rolls[1].fields[0].kind, "select");
  assert.equal(view.fields[0].kind, "select");
  assert.deepEqual([view.fields[1].kind, view.fields[1].value], ["toggle", true]);
  assert.equal(view.buttons[0].tone, "mend");
});

test("shape: the same window with other things entered keeps its shape; a different set of choices changes it", () => {
  const a = buildPrompt(attack());
  const typed = attack();
  typed.rolls[0].formula = "1d20 + 6 + 2";
  typed.rolls[0].fields[0].value = "2";
  typed.fields[0].value = "twoHanded";
  assert.equal(buildPrompt(typed).shape, a.shape);
  const fewer = attack();
  fewer.fields.shift();
  assert.notEqual(buildPrompt(fewer).shape, a.shape);
  const other = attack();
  other.fields[0].options.push({ value: "offhand", label: "Offhand" });
  assert.notEqual(buildPrompt(other).shape, a.shape);
});

test("odd input does not throw", () => {
  const view = buildPrompt({ buttons: [{ action: "roll" }], rolls: [{}], fields: [{}, { kind: "select" }, { kind: "number", placeholder: "How many" }] });
  assert.equal(view.title, "Roll");
  assert.equal(view.buttons[0].label, "roll");
  assert.equal(view.fields[2].label, "How many");
});
