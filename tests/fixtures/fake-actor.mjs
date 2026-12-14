/** A hand-made stand-in for a dnd5e 5.x character, shaped like the live document (derived values included). */

const ability = (value, mod, save, proficient = 0) => ({ value, mod, save: { value: save }, proficient });
const skill = (ability, total, value = 0) => ({ ability, total, passive: 10 + total, value });
const activity = (id, type, activation, labels = {}, extra = {}) =>
  ({ id, name: "", type, activation: { type: activation }, labels, canUse: true, rollDamage() {}, ...extra });
const item = (id, name, type, system = {}, labels = {}, sort = 0) =>
  ({ id, name, type, img: `icons/${id}.webp`, sort, system: { activities: [], ...system }, labels });

export const CONFIG_DND5E = {
  abilities: Object.fromEntries([["str", "Strength"], ["dex", "Dexterity"], ["con", "Constitution"], ["int", "Intelligence"],
    ["wis", "Wisdom"], ["cha", "Charisma"]].map(([k, label]) => [k, { label, abbreviation: k }])),
  skills: { acr: { label: "Acrobatics" }, ath: { label: "Athletics" }, ins: { label: "Insight" }, inv: { label: "Investigation" },
    med: { label: "Medicine" }, prc: { label: "Perception" }, rel: { label: "Religion" }, ste: { label: "Stealth" } }
};

export function fakeActor() {
  const mace = item("mace", "Mace", "weapon", {
    quantity: 1, equipped: true,
    activities: [activity("maceAtk", "attack", "action", { toHit: "+5", damage: [{ formula: "1d6 + 2", label: "1d6 + 2 Bludgeoning" }] },
      { damage: { parts: [{}] } })]
  }, { toHit: "+5", damages: [{ formula: "1d6 + 2", damageType: "bludgeoning" }], range: "5 ft" }, 100);
  const shield = item("shield", "Shield", "equipment", { quantity: 1, equipped: true }, {}, 200);
  const potion = item("potion", "Potion of Healing", "consumable", {
    quantity: 3, uses: { value: 1, max: 1 },
    activities: [activity("potionHeal", "heal", "bonus", { damage: [{ formula: "2d4 + 2", label: "2d4 + 2 Healing" }] },
      { healing: { formula: "2d4 + 2" } })]
  }, {}, 300);
  const rope = item("rope", "Hempen Rope", "loot", { quantity: 1 }, {}, 400);
  const channel = item("channel", "Channel Divinity", "feat", {
    type: { value: "class" }, uses: { value: 1, max: 2 },
    activities: [activity("turn", "save", "action", { save: "DC 14 Wisdom" })]
  }, { recovery: "Short Rest", save: "DC 14 Wisdom" }, 100);
  const shieldBlock = item("warcaster", "War Caster", "feat", { type: { value: "feat" } }, {}, 200);
  const flame = item("flame", "Sacred Flame", "spell", {
    level: 0, prepared: 0, method: "spell", properties: new Set(["vocal", "somatic"]),
    activities: [activity("flameSave", "save", "action", { save: "DC 14 Dexterity", damage: [{ formula: "2d8", label: "2d8 Radiant" }] },
      { damage: { parts: [{}] } })]
  }, { components: { vsm: "V, S" }, school: "Evocation", save: "DC 14 Dexterity" }, 100);
  const bless = item("bless", "Bless", "spell", {
    level: 1, prepared: 1, method: "spell", properties: new Set(["vocal", "somatic", "material", "concentration"]),
    activities: [activity("blessUse", "utility", "action")]
  }, { components: { vsm: "V, S, M" }, school: "Enchantment" }, 200);
  const guiding = item("guiding", "Guiding Bolt", "spell", {
    level: 1, prepared: 2, method: "spell", properties: new Set(["vocal", "somatic"]),
    activities: [activity("boltAtk", "attack", "action", { toHit: "+6", damage: [{ formula: "4d6", label: "4d6 Radiant" }] },
      { damage: { parts: [{}] } })]
  }, { components: { vsm: "V, S" }, school: "Evocation", toHit: "+6" }, 300);
  const unprepared = item("sanctuary", "Sanctuary", "spell", { level: 1, prepared: 0, method: "spell", properties: new Set() }, {}, 400);
  const healingWord = item("hword", "Healing Word", "spell", {
    level: 1, prepared: 1, method: "spell", properties: new Set(["vocal"]),
    activities: [activity("hwHeal", "heal", "bonus", { damage: [{ formula: "1d4 + 3", label: "1d4 + 3 Healing" }] }, { healing: { formula: "1d4 + 3" } })]
  }, { components: { vsm: "V" }, school: "Evocation" }, 150);
  const cleric = item("cleric", "Cleric", "class", { levels: 5 });
  const species = item("dwarf", "Hill Dwarf", "race", {});

  const bless5e = { name: "Bless" };
  return {
    id: "actor1",
    name: "Akra Stonehammer",
    img: "tokens/akra.webp",
    items: [mace, shield, potion, rope, channel, shieldBlock, flame, bless, guiding, unprepared, healingWord, cleric, species],
    effects: [],
    appliedEffects: [
      { id: "eff1", name: "Bless", img: "icons/bless.webp", disabled: false, isTemporary: true, statuses: new Set(["concentrating"]) },
      { id: "eff2", name: "Darkvision", img: "", disabled: false, isTemporary: false, statuses: new Set() }
    ],
    concentration: { items: new Set([bless5e]), effects: new Set() },
    system: {
      details: { level: 5, race: { name: "Hill Dwarf" }, background: { name: "Acolyte" } },
      abilities: {
        cha: ability(10, 0, 3, 1), str: ability(14, 2, 2), dex: ability(8, -1, -1), con: ability(16, 3, 3),
        int: ability(10, 0, 0), wis: ability(17, 3, 6, 1)
      },
      skills: {
        acr: skill("dex", -1), ath: skill("str", 2), ins: skill("wis", 6, 1), inv: skill("int", 0), med: skill("wis", 6, 1),
        prc: skill("wis", 3), rel: skill("int", 3, 1), ste: skill("dex", -1)
      },
      tools: { herb: { ability: "wis", total: 6, value: 1 } },
      attributes: {
        hp: { value: 31, max: 38, effectiveMax: 38, temp: 5 },
        ac: { value: 18 },
        init: { total: -1 },
        prof: 3,
        movement: { walk: 25, units: "ft" },
        inspiration: true,
        exhaustion: 0,
        death: { success: 0, failure: 0 },
        hd: { value: 4, max: 5, bySize: { d8: 4 } },
        spell: { dc: 14, attack: 6 },
        spellcasting: "wis"
      },
      spells: {
        spell1: { level: 1, value: 3, max: 4, type: "spell", label: "1st Level" },
        spell2: { level: 2, value: 3, max: 3, type: "spell", label: "2nd Level" },
        spell3: { level: 3, value: 2, max: 2, type: "spell", label: "3rd Level" },
        spell4: { level: 4, value: 0, max: 0, type: "spell" },
        pact: { level: 0, value: 0, max: 0, type: "pact" }
      },
      currency: { pp: 0, gp: 47, ep: 0, sp: 12, cp: 30 },
      traits: { languages: { labels: { languages: ["Common", "Dwarvish"], ranged: [] } } }
    }
  };
}

export const fakeEnv = () => ({
  config: CONFIG_DND5E, rollMode: "publicroll", versions: { foundry: "13.351", system: "5.3.3" }, modules: [],
  toolLabel: key => ({ herb: "Herbalism Kit" }[key] ?? key)
});
