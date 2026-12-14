/**
 * Turn a live dnd5e character into plain JSON (a "RawSheet") for the phone sheet.
 * Reads dnd5e's own derived values (modifiers, totals, labels) and never recalculates them.
 * Duck-typed and defensive: no Foundry globals, and a missing field leaves that part out instead of throwing.
 */

/** Anything list-like (Array, Foundry Collection, Map, Set, plain object) as an array. */
export function list(x) {
  if ( !x ) return [];
  if ( Array.isArray(x) ) return x;
  if ( Array.isArray(x.contents) ) return x.contents;
  if ( typeof x.values === "function" ) return [...x.values()];
  if ( typeof x[Symbol.iterator] === "function" ) return [...x];
  if ( typeof x === "object" ) return Object.values(x);
  return [];
}

const num = (v, fallback = 0) => {
  if ( (v === null) || (v === undefined) || (v === "") ) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const str = v => ((v === null) || (v === undefined)) ? "" : String(v);
const has = (set, key) => !!set && ((typeof set.has === "function") ? set.has(key) : list(set).includes(key));

function damageText(labels) {
  const parts = list(labels?.damages ?? labels?.damage);
  if ( typeof (labels?.damage) === "string" && !parts.length ) return labels.damage;
  return parts.map(d => {
    if ( typeof d === "string" ) return d;
    if ( d?.label ) return str(d.label);
    return [d?.formula, d?.damageType].filter(Boolean).join(" ");
  }).filter(Boolean).join(", ");
}

function extractActivity(a) {
  const type = str(a?.type);
  const hasDamage = list(a?.damage?.parts).length > 0 || !!a?.healing?.formula || !!a?.healing?.number
    || !!a?.healing?.custom?.enabled || list(a?.labels?.damage).length > 0;
  return {
    id: str(a?.id ?? a?._id),
    name: str(a?.name),
    type,
    activation: str(a?.activation?.type),
    toHit: str(a?.labels?.toHit),
    damage: damageText(a?.labels),
    save: str(a?.labels?.save),
    canAttack: type === "attack",
    canDamage: (typeof a?.rollDamage === "function" || ["attack", "damage", "heal", "save"].includes(type)) && hasDamage,
    canUse: a?.canUse !== false
  };
}

function extractItem(item) {
  const sys = item?.system ?? {};
  const labels = item?.labels ?? {};
  const activities = list(sys.activities).map(extractActivity).filter(a => a.id);
  const usesMax = num(sys.uses?.max);
  // dnd5e 5.1 moved these; the old field is only read when the new one is missing (reading it on 5.1+ logs a warning).
  let prepared = sys.prepared;
  const legacyPrep = (prepared === undefined) ? sys.preparation : null;
  let method = sys.method;
  if ( (prepared === undefined) && legacyPrep ) {
    prepared = legacyPrep.mode === "always" ? 2 : (legacyPrep.prepared ? 1 : 0);
    method = (legacyPrep.mode === "prepared") || (legacyPrep.mode === "always") ? "spell" : legacyPrep.mode;
  }
  return {
    id: str(item?.id ?? item?._id),
    name: str(item?.name),
    img: str(item?.img),
    type: str(item?.type),
    subtype: str(sys.type?.value),
    sort: num(item?.sort),
    quantity: (sys.quantity === undefined) ? null : num(sys.quantity),
    equipped: (sys.equipped === undefined) ? null : !!sys.equipped,
    attuned: !!sys.attuned,
    container: str(sys.container),
    uses: usesMax > 0 ? { value: num(sys.uses?.value), max: usesMax } : null,
    recovery: str(labels.recovery),
    level: (item?.type === "spell") ? num(sys.level) : null,
    school: str(labels.school),
    prepared: num(prepared),
    method: str(method),
    components: str(labels.components?.vsm),
    concentration: has(sys.properties, "concentration"),
    ritual: has(sys.properties, "ritual"),
    activation: str(activities[0]?.activation || sys.activation?.type),
    activationLabel: str(labels.activation),
    toHit: str(labels.toHit ?? activities.find(a => a.toHit)?.toHit),
    damage: damageText(labels) || str(activities.find(a => a.damage)?.damage),
    save: str(labels.save ?? activities.find(a => a.save)?.save),
    range: str(labels.range),
    classLevels: (item?.type === "class") ? num(sys.levels) : null,
    activities
  };
}

/**
 * @param {object} actor   A dnd5e Actor5e (or anything shaped like one).
 * @param {object} [env]
 * @param {object} [env.config]      CONFIG.DND5E
 * @param {string} [env.rollMode]
 * @param {object} [env.versions]    { foundry, system }
 * @param {string[]} [env.modules]   Ids of the active modules.
 * @param {(key:string)=>string} [env.toolLabel]
 * @param {{id:string,name:string}[]} [env.characters]  Every character this user owns.
 * @returns {object} RawSheet
 */
export function extractSheet(actor, env = {}) {
  const sys = actor?.system ?? {};
  const cfg = env.config ?? {};
  const attr = sys.attributes ?? {};

  const abilityKeys = Object.keys(sys.abilities ?? {});
  const order = Object.keys(cfg.abilities ?? {});
  abilityKeys.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const abilities = abilityKeys.map(key => {
    const a = sys.abilities[key] ?? {};
    return {
      key,
      label: str(cfg.abilities?.[key]?.label ?? key.toUpperCase()),
      abbr: str(cfg.abilities?.[key]?.abbreviation ?? key).toUpperCase(),
      value: num(a.value, 10),
      mod: num(a.mod),
      save: num((typeof a.save === "object") ? a.save?.value : a.save),
      proficient: num(a.proficient) > 0
    };
  });

  const skills = Object.keys(sys.skills ?? {}).map(key => {
    const s = sys.skills[key] ?? {};
    return {
      key,
      label: str(cfg.skills?.[key]?.label ?? key),
      ability: str(s.ability).toUpperCase(),
      total: num(s.total),
      passive: num(s.passive),
      proficient: num(s.value ?? s.proficient)
    };
  }).sort((a, b) => a.label.localeCompare(b.label));

  const tools = Object.keys(sys.tools ?? {}).map(key => {
    const t = sys.tools[key] ?? {};
    return {
      key,
      label: str(env.toolLabel?.(key) ?? key),
      ability: str(t.ability).toUpperCase(),
      total: num(t.total),
      proficient: num(t.value ?? t.proficient)
    };
  }).sort((a, b) => a.label.localeCompare(b.label));

  const hp = attr.hp ?? {};
  const bySize = attr.hd?.bySize ?? {};
  const hitDice = Object.keys(bySize).map(denom => ({ denom, value: num(bySize[denom]) }))
    .sort((a, b) => num(a.denom.slice(1)) - num(b.denom.slice(1)));

  const slots = Object.keys(sys.spells ?? {}).map(key => {
    const s = sys.spells[key] ?? {};
    return {
      key,
      level: num(s.level),
      pact: (key === "pact") || (s.type === "pact"),
      label: str(s.label),
      value: num(s.value),
      max: num(s.max)
    };
  }).filter(s => s.max > 0).sort((a, b) => (a.pact - b.pact) || (a.level - b.level));

  const effects = list(actor?.appliedEffects ?? actor?.effects)
    .filter(e => e && !e.disabled && !e.isSuppressed && (e.isTemporary || list(e.statuses).length))
    .map(e => ({ id: str(e.id ?? e._id), name: str(e.name), img: str(e.img) }));

  const items = list(actor?.items).map(extractItem).filter(i => i.id);
  const classes = items.filter(i => i.type === "class").sort((a, b) => b.classLevels - a.classLevels);
  const movement = attr.movement ?? {};

  return {
    v: 1,
    actorId: str(actor?.id ?? actor?._id),
    name: str(actor?.name),
    img: str(actor?.img),
    classes: classes.map(c => ({ name: c.name, levels: c.classLevels })),
    level: num(sys.details?.level),
    species: str((typeof sys.details?.race === "object") ? sys.details?.race?.name : sys.details?.race),
    background: str((typeof sys.details?.background === "object") ? sys.details?.background?.name : sys.details?.background),
    hp: { value: num(hp.value), max: num(hp.effectiveMax ?? hp.max), temp: num(hp.temp) },
    ac: num(attr.ac?.value),
    init: num(attr.init?.total ?? attr.init?.mod),
    prof: num(attr.prof),
    speed: movement.walk ? `${num(movement.walk)} ${str(movement.units || "ft")}` : "",
    inspiration: !!attr.inspiration,
    exhaustion: num(attr.exhaustion),
    death: { success: num(attr.death?.success), failure: num(attr.death?.failure) },
    hitDice,
    hitDiceMax: num(attr.hd?.max),
    abilities,
    skills,
    tools,
    spellcasting: { dc: num(attr.spell?.dc ?? attr.spelldc), attack: num(attr.spell?.attack), ability: str(attr.spellcasting).toUpperCase() },
    slots,
    conditions: effects,
    concentration: list(actor?.concentration?.items).map(i => str(i?.name)).filter(Boolean),
    currency: Object.fromEntries(["pp", "gp", "ep", "sp", "cp"].map(k => [k, num(sys.currency?.[k])])),
    languages: list(sys.traits?.languages?.labels?.languages).map(str),
    items,
    characters: list(env.characters).map(c => ({ id: str(c?.id), name: str(c?.name) })),
    rollMode: str(env.rollMode || "publicroll"),
    versions: { foundry: str(env.versions?.foundry), system: str(env.versions?.system) },
    automation: list(env.modules).some(id => ["midi-qol", "ready-set-roll-5e"].includes(id))
  };
}
