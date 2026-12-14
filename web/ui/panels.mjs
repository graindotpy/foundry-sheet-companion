/** Bottom panels: the HP pad, an item's detail, the roll log and the debug log. */
import { h, actButton } from "./dom.mjs";

/** `argsFor(step)` gives the action's arguments for one fewer (-1) or one more (+1); the bridge applies it to the live count. */
function stepper(label, value, act, argsFor, { min = 0, max = Infinity } = {}) {
  return h("div", { class: "field" },
    h("span", { class: "field-label" }, label),
    h("div", { class: "stepper" },
      actButton(act, argsFor(-1), { class: "step", disabled: value <= min, "aria-label": "One fewer" }, "−"),
      h("span", { class: "count" }, Number.isFinite(max) ? `${value} / ${max}` : String(value)),
      actButton(act, argsFor(1), { class: "step", disabled: value >= max, "aria-label": "One more" }, "+")));
}

export const PANELS = {
  /** state: { type:"hp", entry:"" } */
  hp(state, ctx) {
    const hp = ctx.model.header.hp;
    const amount = Number(state.entry || 0);
    const key = k => h("button", { type: "button", class: "key", dataset: { key: k }, "aria-label": k === "⌫" ? "Delete" : k }, k);
    const apply = (mode, label, cls) => actButton("applyHp", { mode, amount }, { class: `btn ${cls}`, disabled: !state.entry, dataset: { closes: "1" } }, label);
    return h("div", { class: "panel-body" },
      h("h2", {}, `Hit points ${hp.value} of ${hp.max}${hp.temp ? `, ${hp.temp} temporary` : ""}`),
      h("output", { class: "entry", "aria-live": "polite" }, state.entry || "0"),
      h("div", { class: "keys" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map(key)),
      h("div", { class: "pair" }, apply("damage", "Take damage", "harm"), apply("heal", "Heal", "mend")),
      h("div", { class: "pair" }, apply("temp", "Set temporary HP", ""), apply("set", "Set HP to this", "")));
  },

  /** state: { type:"item", itemId, html? } */
  item(state, ctx) {
    const row = ctx.findRow(state.itemId);
    if ( !row ) return h("div", { class: "panel-body" }, h("h2", {}, "No longer on the sheet"), h("p", { class: "plain" }, "This item was removed."));
    const buttons = row.activities.map(a => {
      const many = row.activities.length > 1;
      const verb = a.canAttack ? "Attack" : (row.kind === "spell" ? "Cast" : "Use");
      const detail = [a.toHit && `${a.toHit} to hit`, a.save].filter(Boolean).join(", ");
      return h("div", { class: "activity" },
        (many || detail) && h("p", { class: "plain" }, [many ? a.name : "", detail].filter(Boolean).join(": ")),
        h("div", { class: "pair" },
          actButton("useItem", { itemId: row.id, activityId: a.id }, { class: "btn primary" }, verb),
          a.canDamage && actButton("rollDamage", { itemId: row.id, activityId: a.id }, { class: "btn", dataset: { fast: "1" } },
            a.damage ? `Roll ${a.damage}` : "Roll damage")));
    });
    if ( !row.activities.length && ["consumable", "feat", "spell"].includes(row.kind) ) {
      buttons.push(actButton("useItem", { itemId: row.id }, { class: "btn wide" }, "Show in chat"));
    }
    const held = ["weapon", "equipment", "consumable", "tool", "loot", "container"].includes(row.kind);
    return h("div", { class: "panel-body" },
      h("h2", {}, row.name),
      (row.meta || row.damage) && h("p", { class: "plain quiet" }, [row.damage, row.meta].filter(Boolean).join(", ")),
      ...buttons,
      row.uses && stepper("Uses left", row.uses.value, "setItemUses", delta => ({ itemId: row.id, delta }), { max: row.uses.max }),
      held && (row.quantity !== null) && stepper("Quantity", row.quantity ?? 0, "setItemQuantity", delta => ({ itemId: row.id, delta })),
      held && (row.equipped !== null) && h("div", { class: "field" },
        h("span", { class: "field-label" }, row.equipped ? "Equipped" : "Not equipped"),
        actButton("setEquipped", { itemId: row.id, equipped: !row.equipped }, { class: "btn" }, row.equipped ? "Unequip" : "Equip")),
      h("div", { class: "description", html: state.html ?? "" }),
      (state.html === undefined) && ctx.live && h("p", { class: "plain quiet" }, "Loading the description…"));
  },

  /** state: { type:"rolls" } */
  rolls(state, ctx) {
    return h("div", { class: "panel-body" },
      h("h2", {}, "Your last rolls"),
      ctx.rolls.length
        ? h("ol", { class: "rolls" }, ctx.rolls.map(r => h("li", { class: `roll ${r.kind}${r.crit ? " crit" : ""}${r.fumble ? " fumble" : ""}` },
          h("span", { class: "roll-total" }, String(r.total)),
          h("span", { class: "row-main" }, h("span", { class: "row-name" }, r.label), h("span", { class: "row-meta" }, [r.formula, r.dice].filter(Boolean).join("   "))))))
        : h("p", { class: "plain" }, "Nothing rolled yet. Tap any gold number to roll it."));
  },

  /** state: { type:"log" } */
  log(state, ctx) {
    const text = ctx.logText() || "Nothing logged.";
    return h("div", { class: "panel-body" },
      h("h2", {}, "Debug log"),
      h("button", { type: "button", class: "btn wide", dataset: { host: "copyLog" } }, "Copy the log"),
      h("pre", { class: "log" }, text));
  }
};
