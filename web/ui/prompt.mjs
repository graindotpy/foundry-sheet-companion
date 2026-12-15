/**
 * The sheet's own roll box: dnd5e's choices for one roll (bonus, advantage, attack mode …) drawn in the sheet's style.
 * `view` comes from model/prompt.mjs. What the player has entered lives in `values` (by field name) in app.mjs, so the
 * box can be redrawn or updated without losing it.
 */
import { h } from "./dom.mjs";

function control(f, values) {
  const value = f.name in values ? values[f.name] : f.value;
  if ( f.kind === "choice" ) {
    return h("div", { class: "ask" },
      f.label && h("span", { class: "ask-label" }, f.label),
      h("div", { class: `choices of${f.options.length}`, role: "group", "aria-label": f.label || null },
        f.options.map(o => h("button", { type: "button", class: o.value === value ? "seg on" : "seg", "aria-pressed": String(o.value === value),
          dataset: { promptField: f.name, value: o.value } }, o.label))));
  }
  if ( f.kind === "select" ) {
    return h("label", { class: f.inline ? "ask inline" : "ask" },
      f.label && h("span", { class: "ask-label" }, f.label),
      h("select", { class: "input", dataset: { promptField: f.name } },
        f.options.map(o => h("option", { value: o.value, selected: o.value === value }, o.label))));
  }
  if ( f.kind === "toggle" ) {
    return h("div", { class: "ask" },
      h("button", { type: "button", class: value ? "btn toggle on" : "btn toggle", "aria-pressed": String(!!value),
        dataset: { promptField: f.name, toggle: "1" } }, f.label || f.name));
  }
  return h("label", { class: "ask" },
    f.label && h("span", { class: "ask-label" }, f.label),
    h("input", { class: "input", type: "text", inputmode: f.kind === "number" ? "decimal" : "text", value: String(value ?? ""),
      placeholder: f.placeholder || null, autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false",
      enterkeyhint: "done", dataset: { promptField: f.name } }));
}

export function promptPanel(view, values = {}) {
  return h("div", { class: "panel-body prompt", dataset: { prompt: view.id } },
    h("h2", {}, view.title),
    view.subtitle && h("p", { class: "plain quiet" }, view.subtitle),
    view.rolls.map(r => h("div", { class: "ask-roll" },
      h("p", { class: "formula" }, h("span", { class: "formula-text" }, r.formula), h("span", { class: "formula-kind" }, r.label)),
      r.fields.map(f => control(f, values)))),
    view.fields.map(f => control(f, values)),
    h("div", { class: `answers of${view.buttons.length}` },
      view.buttons.map(b => h("button", { type: "button", class: `btn answer${b.primary ? " primary" : ""}${b.tone ? ` ${b.tone}` : ""}`,
        dataset: { promptPress: b.action } }, b.label))));
}

/**
 * Bring a drawn box up to date with a new state of the same window (same `shape`) without redrawing it: the formulas
 * follow what was entered, and the keyboard and what is being typed are left alone.
 */
export function patchPrompt(panelEl, view, values = {}) {
  const formulas = panelEl.querySelectorAll(".formula");
  view.rolls.forEach((r, i) => {
    const line = formulas[i];
    if ( !line ) return;
    line.querySelector(".formula-text").textContent = r.formula;
    line.querySelector(".formula-kind").textContent = r.label;
  });
  for ( const f of [...view.rolls.flatMap(r => r.fields), ...view.fields] ) {
    if ( f.kind === "text" || f.kind === "number" ) continue; // the player's own typing is the newer truth
    const value = f.name in values ? values[f.name] : f.value;
    for ( const el of panelEl.querySelectorAll("[data-prompt-field]") ) {
      if ( el.dataset.promptField !== f.name ) continue;
      if ( el.tagName === "SELECT" ) el.value = value;
      else {
        const on = f.kind === "toggle" ? !!value : (el.dataset.value === value);
        el.classList.toggle("on", on);
        el.setAttribute("aria-pressed", String(on));
      }
    }
  }
}
