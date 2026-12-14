/** Turn a chat message (already reduced to plain data by the bridge) into one line for the result strip. Pure. */

const KINDS = { attack: "attack", damage: "damage", healing: "damage", save: "save", ability: "check", skill: "check",
  tool: "check", death: "save", hitDie: "other", initiative: "check", concentration: "save" };

/**
 * @param {object} msg  { id, flavor, title, type, rolls:[{ total, formula, dice:[{ faces, results:[n] }] }] }
 * @returns {{id:string,label:string,total:number,formula:string,dice:string,kind:string,crit:boolean,fumble:boolean}|null}
 */
export function summariseMessage(msg) {
  const rolls = Array.isArray(msg?.rolls) ? msg.rolls.filter(r => Number.isFinite(Number(r?.total))) : [];
  if ( !rolls.length ) return null;
  const kind = KINDS[msg.type] ?? "other";
  const d20 = (kind !== "damage") && rolls[0].dice?.some(d => d.faces === 20);
  const total = d20 ? Number(rolls[0].total) : rolls.reduce((sum, r) => sum + Number(r.total), 0);
  const kept = d20 ? (rolls[0].dice.find(d => d.faces === 20)?.results ?? []) : [];
  const dice = rolls.flatMap(r => r.dice ?? []).filter(d => d.results?.length)
    .map(d => `d${d.faces}: ${d.results.join(", ")}`).join("  ");
  return {
    id: String(msg.id ?? ""),
    label: stripTags(msg.flavor || msg.title || "Roll"),
    total,
    formula: rolls.map(r => r.formula).filter(Boolean).join(" + "),
    dice,
    kind,
    crit: d20 && kept.length > 0 && kept.includes(20),
    fumble: d20 && kept.length > 0 && kept.every(n => n === 1)
  };
}

function stripTags(s) {
  return String(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}
