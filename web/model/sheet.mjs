/** RawSheet (from bridge/extract.mjs) to what each page of the phone sheet shows. Pure: no Foundry, no DOM. */
import { signed, ordinal } from "./format.mjs";

const ACTION_GROUPS = [
  { id: "action", title: "Actions" },
  { id: "bonus", title: "Bonus actions" },
  { id: "reaction", title: "Reactions" },
  { id: "other", title: "Other" }
];
const INVENTORY_GROUPS = [
  { id: "weapon", title: "Weapons" },
  { id: "equipment", title: "Equipment" },
  { id: "consumable", title: "Consumables" },
  { id: "tool", title: "Tools" },
  { id: "container", title: "Containers" },
  { id: "loot", title: "Loot" }
];
const FEATURE_TITLES = { class: "Class features", subclass: "Class features", race: "Species traits",
  background: "Background", feat: "Feats", monster: "Traits" };
const METHOD_LABELS = { pact: "Pact", innate: "Innate", atwill: "At will", ritual: "Ritual" };

const byName = (a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name);
const arr = x => Array.isArray(x) ? x : [];

/** One tappable row for an item, spell or feature. */
function itemRow(item, automation) {
  const acts = arr(item.activities).filter(a => a.canUse !== false);
  const primary = acts[0] ?? null;
  const meta = [];
  if ( item.type === "spell" ) {
    if ( item.components ) meta.push(item.components);
    if ( item.concentration ) meta.push("Concentration");
    if ( item.ritual ) meta.push("Ritual");
    if ( METHOD_LABELS[item.method] ) meta.push(METHOD_LABELS[item.method]);
  } else {
    if ( item.range ) meta.push(item.range);
    if ( item.recovery ) meta.push(item.recovery);
  }
  if ( item.save ) meta.push(item.save);
  return {
    id: item.id,
    name: item.name,
    img: item.img,
    kind: item.type,
    meta: meta.join(", "),
    // A torch can be swung too, but a to-hit number on a pack item reads as a count. Its panel still has the attack.
    toHit: ["weapon", "spell", "feat"].includes(item.type) ? (item.toHit || "") : "",
    damage: item.damage || "",
    uses: item.uses ?? null,
    quantity: item.quantity,
    equipped: item.equipped,
    attuned: !!item.attuned,
    canUse: acts.length > 0,
    activities: acts.map(a => ({
      id: a.id,
      name: a.name || item.name,
      toHit: a.toHit || "",
      damage: a.damage || "",
      save: a.save || "",
      canAttack: !automation && !!a.canAttack,
      canDamage: !automation && !!a.canDamage
    })),
    primaryActivityId: primary?.id ?? null
  };
}

function actionGroup(item) {
  const t = item.activation;
  return ["action", "bonus", "reaction"].includes(t) ? t : "other";
}

function subtitle(raw) {
  const classes = arr(raw.classes).map(c => `${c.name} ${c.levels}`).join(" / ");
  return [raw.species, classes || (raw.level ? `Level ${raw.level}` : "")].filter(Boolean).join(" ");
}

/**
 * @param {object} raw  RawSheet. Anything missing is treated as empty.
 * @returns {{header:object, pages:Array<{id:string,title:string}>}}
 */
export function buildPages(raw, encounter = null) {
  raw = raw ?? {};
  const items = arr(raw.items);
  const automation = !!raw.automation;
  const hp = raw.hp ?? { value: 0, max: 0, temp: 0 };

  const header = {
    name: raw.name || (raw.noCharacter && raw.userName) || "No character",
    // A login with no character (a GM, usually) has no hit points or initiative to show: the header is its name only.
    bare: !!raw.noCharacter,
    subtitle: subtitle(raw),
    img: raw.img || "",
    hp: { value: hp.value ?? 0, max: hp.max ?? 0, temp: hp.temp ?? 0 },
    ac: raw.ac ?? 0,
    init: signed(raw.init ?? 0),
    conditions: arr(raw.conditions).map(c => c.name).filter(n => n && !arr(raw.concentration).includes(n)),
    concentration: arr(raw.concentration),
    down: (hp.max > 0) && (hp.value <= 0)
  };

  const pages = [];

  // Abilities
  const passive = key => arr(raw.skills).find(s => s.key === key)?.passive;
  const stats = [];
  if ( raw.prof !== undefined ) stats.push({ label: "Proficiency", value: signed(raw.prof) });
  if ( raw.speed ) stats.push({ label: "Speed", value: raw.speed });
  for ( const [key, label] of [["prc", "Passive Perception"], ["inv", "Passive Investigation"], ["ins", "Passive Insight"]] ) {
    if ( passive(key) !== undefined ) stats.push({ label, value: String(passive(key)) });
  }
  if ( raw.exhaustion ) stats.push({ label: "Exhaustion", value: String(raw.exhaustion) });
  pages.push({
    id: "abilities",
    title: "Abilities",
    abilities: arr(raw.abilities).map(a => ({ key: a.key, label: a.label, abbr: a.abbr, value: a.value,
      mod: signed(a.mod), save: signed(a.save), proficient: !!a.proficient })),
    stats,
    inspiration: !!raw.inspiration,
    hitDice: arr(raw.hitDice).map(h => ({ denom: h.denom, value: h.value })),
    hitDiceMax: raw.hitDiceMax ?? 0,
    death: { show: header.down, success: raw.death?.success ?? 0, failure: raw.death?.failure ?? 0 }
  });

  // Skills
  pages.push({
    id: "skills",
    title: "Skills",
    skills: arr(raw.skills).map(s => ({ key: s.key, label: s.label, ability: s.ability, total: signed(s.total),
      proficient: s.proficient ?? 0 })),
    tools: arr(raw.tools).map(t => ({ key: t.key, label: t.label, ability: t.ability, total: signed(t.total),
      proficient: t.proficient ?? 0 }))
  });

  // Actions: weapons, and features or equipment that can be used.
  const actionItems = items.filter(i => arr(i.activities).length && (
    (i.type === "weapon") || (i.type === "feat") || ((i.type === "equipment") && (i.equipped !== false))));
  pages.push({
    id: "actions",
    title: "Actions",
    groups: ACTION_GROUPS.map(g => ({ ...g,
      items: actionItems.filter(i => actionGroup(i) === g.id)
        .sort((a, b) => ((a.type !== "weapon") - (b.type !== "weapon")) || byName(a, b))
        .map(i => itemRow(i, automation)) }))
      .filter(g => g.items.length)
  });

  // Spells: cantrips, prepared spells, and anything cast another way (pact, innate, at will, ritual).
  const spells = items.filter(i => (i.type === "spell")
    && ((i.level === 0) || (i.prepared >= 1) || (i.method && (i.method !== "spell"))));
  const slots = arr(raw.slots);
  if ( spells.length || slots.length ) {
    const levels = [...new Set([...spells.map(s => s.level ?? 0), ...slots.filter(s => !s.pact).map(s => s.level)])]
      .sort((a, b) => a - b);
    pages.push({
      id: "spells",
      title: "Spells",
      dc: raw.spellcasting?.dc ?? 0,
      attack: signed(raw.spellcasting?.attack ?? 0),
      ability: raw.spellcasting?.ability ?? "",
      pact: slots.filter(s => s.pact).map(s => ({ key: s.key, level: s.level, value: s.value, max: s.max,
        title: `Pact slots (${ordinal(s.level)} level)` })),
      levels: levels.map(level => {
        const slot = slots.find(s => !s.pact && (s.level === level));
        return {
          level,
          title: level === 0 ? "Cantrips" : `${ordinal(level)} level`,
          slot: slot ? { key: slot.key, value: slot.value, max: slot.max } : null,
          spells: spells.filter(s => (s.level ?? 0) === level).sort(byName).map(i => itemRow(i, automation))
        };
      })
    });
  }

  // Inventory
  const held = items.filter(i => INVENTORY_GROUPS.some(g => g.id === i.type));
  const currency = raw.currency ?? {};
  pages.push({
    id: "inventory",
    title: "Inventory",
    currency: ["pp", "gp", "ep", "sp", "cp"].map(k => ({ key: k, value: currency[k] ?? 0 })),
    groups: INVENTORY_GROUPS.map(g => ({ ...g,
      items: held.filter(i => i.type === g.id).sort(byName).map(i => itemRow(i, automation)) }))
      .filter(g => g.items.length)
  });

  // Features
  const feats = items.filter(i => i.type === "feat");
  const featureGroups = [];
  for ( const f of feats.sort(byName) ) {
    const title = FEATURE_TITLES[f.subtype] ?? "Features";
    let group = featureGroups.find(g => g.title === title);
    if ( !group ) featureGroups.push(group = { id: title, title, items: [] });
    group.items.push(itemRow(f, automation));
  }
  pages.push({
    id: "features",
    title: "Features",
    origin: [raw.species && { label: "Species", value: raw.species }, raw.background && { label: "Background", value: raw.background }]
      .filter(Boolean),
    groups: featureGroups,
    languages: arr(raw.languages)
  });

  // A login with no character has no character pages at all.
  if ( raw.noCharacter ) pages.length = 0;
  if ( raw.noCharacter ) header.subtitle = raw.gm ? "Game Master" : "No character is assigned to you";

  pages.push(encounterPage(encounter));

  // More
  pages.push({
    id: "more",
    title: "More",
    rollMode: raw.rollMode || "publicroll",
    actorId: raw.actorId || "",
    /** No character: nothing to rest or roll, and a GM (who owns every character) is not offered one to play. */
    bare: !!raw.noCharacter,
    characters: raw.noCharacter ? [] : arr(raw.characters),
    versions: raw.versions ?? { foundry: "", system: "" },
    automation
  });

  return { header, pages };
}

/**
 * The Encounter page: the running combat as the bridge read it (bridge/extract-encounter.mjs), ready to draw.
 * @param {object|null} enc
 */
export function encounterPage(enc) {
  const rows = arr(enc?.combatants).map(c => {
    const hp = c?.hp ? { value: c.hp.value ?? 0, max: c.hp.max ?? 0, temp: c.hp.temp ?? 0 } : null;
    if ( hp ) {
      hp.pct = hp.max > 0 ? Math.round(100 * Math.min(1, Math.max(0, hp.value / hp.max))) : 0;
      hp.state = (hp.max > 0) && (hp.value <= 0) ? "down" : hp.pct <= 50 ? "hurt" : "";
    }
    return {
      id: String(c?.id ?? ""), name: String(c?.name || "Unknown"), initiative: String(c?.initiative ?? "") || "–",
      active: !!c?.active, defeated: !!c?.defeated, hidden: !!c?.hidden, mine: !!c?.mine, hp,
      conditions: arr(c?.conditions).filter(Boolean).join(", ")
    };
  });
  const active = rows.find(r => r.active) ?? null;
  return {
    id: "encounter",
    title: "Encounter",
    running: !!enc,
    started: !!enc?.started,
    round: enc?.round ?? 0,
    rows,
    activeId: active?.id ?? "",
    /** Whether it is this player's own combatant's turn. */
    yours: !!active?.mine
  };
}

/** Find an item row's source item in a RawSheet. */
export function findItem(raw, itemId) {
  return arr(raw?.items).find(i => i.id === itemId) ?? null;
}
