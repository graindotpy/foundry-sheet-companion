/**
 * dnd5e's roll window, read as plain data and worked from a distance.
 *
 * The sheet shows its own roll box, but the choices in it are dnd5e's: the real window is opened by dnd5e as always,
 * kept out of sight (see dialogs.mjs), read here into a description the sheet can draw, and filled in and pressed
 * here when the player answers. So every formula, option and rule stays dnd5e's own, on any version of it.
 *
 * Works on the window's element only (no Foundry globals), in the shape Foundry 13 and dnd5e 5 give it:
 *   .window-title, .window-subtitle
 *   ul.formulas > li   one per roll: .formula, a label, and its own fields (situational bonus, damage type)
 *   .form-group        every other field (roll mode, attack mode, ammunition, ability …)
 *   button[type=submit][data-action]   the answers (advantage / normal / disadvantage, critical / normal, roll)
 */

const text = node => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

/** One form control as plain data. Its `name` is the way back to it. */
function readField(control) {
  const tag = control.tagName.toLowerCase();
  const group = control.closest(".form-group");
  const label = text(group?.querySelector("label")) || control.getAttribute("aria-label") || "";
  const base = { name: control.name, label, placeholder: control.getAttribute("placeholder") ?? "" };
  if ( tag === "select" ) {
    return { ...base, kind: "select", value: control.value,
      options: [...control.options].filter(o => !o.disabled).map(o => ({ value: o.value, label: text(o) })) };
  }
  if ( control.type === "checkbox" ) return { ...base, kind: "checkbox", value: !!control.checked };
  if ( control.type === "number" ) return { ...base, kind: "number", value: control.value };
  return { ...base, kind: "text", value: control.value };
}

const isField = c => !!c.name && !c.disabled && !["hidden", "submit", "button", "radio", "file"].includes(c.type);

/** Is this one of dnd5e's roll windows (and not a casting or rest window, which the sheet still shows as they are)? */
export function isRollPrompt(el) {
  return !!el?.classList?.contains("roll-configuration");
}

/**
 * @param {Element} el  The window.
 * @returns {{id:string,title:string,subtitle:string,rolls:object[],fields:object[],buttons:object[]}}
 */
export function readPrompt(el) {
  const controls = [...el.querySelectorAll("select, input, textarea")].filter(isField);
  const lines = [...el.querySelectorAll(".formulas > li")];
  const rolls = lines.map(li => {
    const own = controls.filter(c => li.contains(c));
    const label = li.querySelector(".formula-line .label");
    // A label that holds a choice (the damage type) is drawn as that choice, not as words.
    return { formula: text(li.querySelector(".formula")), label: label?.querySelector("select") ? "" : text(label), fields: own.map(readField) };
  });
  const fields = controls.filter(c => !lines.some(li => li.contains(c))).map(readField);
  const buttons = [...el.querySelectorAll("button[data-action]")]
    .filter(b => !b.closest(".window-header") && !b.disabled && (b.dataset.action !== "close"))
    .map(b => ({ action: b.dataset.action, label: text(b), primary: b.hasAttribute("autofocus") }));
  return { id: el.id || "", title: text(el.querySelector(".window-title")), subtitle: text(el.querySelector(".window-subtitle")), rolls, fields, buttons };
}

/**
 * Put the player's choices into the window and tell dnd5e they changed, the way typing in it would.
 * @param {Element} el
 * @param {Record<string, string|boolean>} [values]  By field name.
 * @returns {boolean}  Whether anything was put in.
 */
export function fillPrompt(el, values = {}) {
  let last = null;
  for ( const [name, value] of Object.entries(values ?? {}) ) {
    const control = [...el.querySelectorAll("select, input, textarea")].find(c => (c.name === name) && isField(c));
    if ( !control ) continue;
    if ( control.type === "checkbox" ) control.checked = !!value;
    else control.value = String(value ?? "");
    last = control;
  }
  // One "change" is enough: dnd5e rebuilds every roll from the whole form.
  last?.dispatchEvent(new Event("change", { bubbles: true }));
  return !!last;
}

/** Press one of the window's own answers. */
export function pressPrompt(el, action) {
  const button = [...el.querySelectorAll("button[data-action]")].find(b => (b.dataset.action === action) && !b.closest(".window-header"));
  if ( !button ) return false;
  button.click();
  return true;
}
