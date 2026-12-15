/**
 * dnd5e's roll window (plain data from the bridge, see bridge/prompts.mjs) turned into what the sheet's own roll box
 * shows. Pure: nothing here decides a rule, it only chooses how each of dnd5e's own choices is drawn.
 */

/** The same words the More page uses for who sees a roll, by Foundry's names for the modes (13 and 14). */
const WHO = { publicroll: "Everyone", gmroll: "GM and me", blindroll: "GM only", selfroll: "Only me",
  public: "Everyone", gm: "GM and me", blind: "GM only", self: "Only me" };
/** Colour for an answer: the kinder one green, the harsher one red. */
const TONE = { advantage: "mend", disadvantage: "harm", critical: "mend" };
const SHORT = 14;

function field(raw) {
  const name = String(raw?.name ?? "");
  const base = { name, label: String(raw?.label ?? ""), placeholder: "", value: raw?.value ?? "" };
  if ( raw?.kind === "checkbox" ) return { ...base, kind: "toggle", value: !!raw.value };
  if ( raw?.kind === "select" ) {
    let options = (raw.options ?? []).map(o => ({ value: String(o?.value ?? ""), label: String(o?.label ?? o?.value ?? "") }));
    if ( name === "rollMode" ) {
      // Seldom changed for one roll (the More page sets it for all), so it takes one line, not a row of buttons.
      if ( options.every(o => WHO[o.value]) ) options = options.map(o => ({ value: o.value, label: WHO[o.value] }));
      return { ...base, label: "Who sees it", kind: "select", inline: true, value: String(raw.value ?? ""), options };
    }
    // A few short choices are buttons side by side; many, or long ones, are a list to pick from.
    if ( /(^|\.)damageType$/.test(name) && !base.label ) base.label = "Damage type";
    const few = (options.length >= 2) && (options.length <= 4) && options.every(o => o.label && (o.label.length <= SHORT));
    return { ...base, kind: few ? "choice" : "select", value: String(raw.value ?? ""), options };
  }
  if ( /(^|\.)situational$/.test(name) ) {
    return { ...base, kind: "text", label: "Situational bonus", placeholder: "For example 2 or 1d4", value: String(raw.value ?? "") };
  }
  return { ...base, kind: raw?.kind === "number" ? "number" : "text", label: base.label || String(raw?.placeholder ?? ""),
    placeholder: base.label ? String(raw?.placeholder ?? "") : "", value: String(raw?.value ?? "") };
}

/**
 * @param {object|null} raw  { id, title, subtitle, rolls:[{ formula, label, fields }], fields, buttons:[{ action, label, primary }] }
 * @returns {object|null}    The same, ready to draw, plus `shape`: equal for two states of one window that differ only
 *                           in what has been entered, so the box can be updated in place while the player types.
 */
export function buildPrompt(raw) {
  if ( !raw || !Array.isArray(raw.buttons) || !raw.buttons.length ) return null;
  const rolls = (raw.rolls ?? []).map(r => ({
    formula: String(r?.formula ?? ""),
    // "Formula" says nothing next to a formula. A damage type does.
    label: /^formula$/i.test(String(r?.label ?? "")) ? "" : String(r?.label ?? ""),
    fields: (r?.fields ?? []).map(field)
  }));
  const fields = (raw.fields ?? []).map(field);
  const named = raw.buttons.find(b => b?.primary) ?? raw.buttons.find(b => ["normal", "roll"].includes(b?.action)) ?? raw.buttons.at(-1);
  const buttons = raw.buttons.map(b => ({ action: String(b.action), label: String(b.label || b.action), tone: TONE[b.action] ?? "", primary: b === named }));
  const all = [...rolls.flatMap(r => r.fields), ...fields];
  const shape = JSON.stringify([rolls.length, all.map(f => [f.name, f.kind, f.options?.map(o => o.value)]), buttons.map(b => b.action)]);
  return { id: String(raw.id ?? ""), title: String(raw.title || "Roll"), subtitle: String(raw.subtitle ?? ""), rolls, fields, buttons, shape };
}
