/** One function per page of the sheet. Each takes the page's view model (model/sheet.mjs) and returns an element. */
import { h, actButton } from "./dom.mjs";

/** The roll chip: every number you can tap to roll sits in one of these. A long press rolls without options. */
function chip(label, act, args, title) {
  return actButton(act, args, { class: "chip", dataset: { fast: "1" }, "aria-label": title ?? label }, label);
}

function section(title, ...children) {
  return h("section", { class: "block" }, title && h("h2", {}, title), ...children);
}

function profMark(level) {
  const cls = level >= 2 ? "prof expert" : level >= 1 ? "prof full" : level > 0 ? "prof half" : "prof";
  const text = level >= 2 ? "Expertise" : level >= 1 ? "Proficient" : level > 0 ? "Half proficient" : "Not proficient";
  return h("span", { class: cls, role: "img", "aria-label": text });
}

/** `argsFor(step)` gives the action's arguments for one fewer (-1) or one more (+1). */
function pips(value, max, act, argsFor) {
  if ( max > 12 ) {
    return h("div", { class: "stepper" },
      actButton(act, argsFor(-1), { class: "step", "aria-label": "One fewer" }, "−"),
      h("span", { class: "count" }, `${value} / ${max}`),
      actButton(act, argsFor(1), { class: "step", "aria-label": "One more" }, "+"));
  }
  const row = h("div", { class: "pips", role: "group", "aria-label": `${value} of ${max} left` });
  for ( let i = 0; i < max; i++ ) {
    const filled = i < value;
    row.append(actButton(act, argsFor(filled ? -1 : 1),
      { class: filled ? "pip on" : "pip", "aria-label": filled ? "Spend one" : "Restore one" }));
  }
  return row;
}

/** A row for an item, spell or feature. Tapping it opens its panel. */
function itemRowEl(row) {
  const right = [];
  if ( row.toHit ) right.push(h("span", { class: "tohit" }, row.toHit));
  if ( row.uses ) right.push(h("span", { class: "uses" }, `${row.uses.value}/${row.uses.max}`));
  else if ( (row.quantity !== null) && (row.quantity !== undefined) && (row.quantity !== 1) ) {
    right.push(h("span", { class: "uses" }, `×${row.quantity}`));
  }
  return h("button", { type: "button", class: `row item${row.equipped === false ? " stowed" : ""}`, dataset: { panel: "item", item: row.id } },
    h("span", { class: "row-main" },
      h("span", { class: "row-name" }, row.name, row.attuned && h("span", { class: "tag" }, "attuned")),
      (row.damage || row.meta) && h("span", { class: "row-meta" }, [row.damage, row.meta].filter(Boolean).join(", "))),
    h("span", { class: "row-right" }, ...right));
}

function groups(list, empty) {
  if ( !list.length ) return h("p", { class: "empty" }, empty);
  return list.map(g => section(g.title, ...g.items.map(itemRowEl)));
}

export const PAGES = {
  abilities(p) {
    const grid = h("div", { class: "abilities" }, p.abilities.map(a => h("div", { class: "ability" },
      h("span", { class: "ability-name" }, a.label),
      h("span", { class: "ability-score" }, String(a.value)),
      h("div", { class: "ability-rolls" },
        h("label", {}, "Check", chip(a.mod, "rollAbility", { ability: a.key }, `${a.label} check ${a.mod}`)),
        h("label", { class: a.proficient ? "is-prof" : "" }, "Save", chip(a.save, "rollSave", { ability: a.key }, `${a.label} save ${a.save}`))))));
    const stats = h("dl", { class: "stats" }, p.stats.map(s => h("div", {}, h("dt", {}, s.label), h("dd", {}, s.value))));
    const extras = [];
    if ( p.death.show ) {
      extras.push(section("Death saves",
        h("div", { class: "death" },
          h("span", {}, `Successes ${p.death.success} of 3`),
          h("span", {}, `Failures ${p.death.failure} of 3`),
          actButton("rollDeathSave", {}, { class: "btn primary", dataset: { fast: "1" } }, "Roll death save"))));
    }
    extras.push(section("Hit dice",
      p.hitDice.length
        ? h("div", { class: "hitdice" }, p.hitDice.map(d =>
          actButton("rollHitDie", { denomination: d.denom }, { class: "btn", disabled: d.value <= 0 }, `Roll ${d.denom} (${d.value} left)`)))
        : h("p", { class: "empty" }, "No hit dice.")));
    extras.push(section("Inspiration",
      actButton("toggleInspiration", {}, { class: p.inspiration ? "btn toggle on" : "btn toggle", "aria-pressed": String(p.inspiration) },
        p.inspiration ? "Inspired. Tap to spend." : "No inspiration. Tap to gain.")));
    return h("div", { class: "page-body" }, grid, stats, ...extras);
  },

  skills(p) {
    const rowFor = (s, act, key) => h("div", { class: "row skill" },
      profMark(s.proficient),
      h("span", { class: "row-main" }, h("span", { class: "row-name" }, s.label), h("span", { class: "row-meta" }, s.ability)),
      chip(s.total, act, { [key]: s.key }, `${s.label} ${s.total}`));
    return h("div", { class: "page-body" },
      p.skills.length ? section(null, ...p.skills.map(s => rowFor(s, "rollSkill", "skill"))) : h("p", { class: "empty" }, "No skills on this sheet."),
      p.tools.length ? section("Tools", ...p.tools.map(t => rowFor(t, "rollTool", "tool"))) : null);
  },

  actions(p) {
    return h("div", { class: "page-body" }, groups(p.groups, "Nothing to attack or use yet. Weapons and usable features show here."));
  },

  spells(p) {
    const head = h("dl", { class: "stats" },
      h("div", {}, h("dt", {}, "Save DC"), h("dd", {}, String(p.dc))),
      h("div", {}, h("dt", {}, "Spell attack"), h("dd", {}, p.attack)),
      p.ability && h("div", {}, h("dt", {}, "Ability"), h("dd", {}, p.ability)));
    const pact = p.pact.map(s => section(s.title, pips(s.value, s.max, "setSlots", delta => ({ key: s.key, delta }))));
    const levels = p.levels.map(l => section(l.title,
      l.slot && h("div", { class: "slots" }, h("span", { class: "slots-label" }, `Slots ${l.slot.value} of ${l.slot.max}`),
        pips(l.slot.value, l.slot.max, "setSlots", delta => ({ key: l.slot.key, delta }))),
      ...l.spells.map(itemRowEl),
      !l.spells.length && h("p", { class: "empty" }, "No spells prepared at this level.")));
    return h("div", { class: "page-body" }, head, ...pact, ...levels);
  },

  inventory(p) {
    const coins = p.currency.filter(c => c.value > 0);
    return h("div", { class: "page-body" },
      h("dl", { class: "stats coins" }, (coins.length ? coins : p.currency.filter(c => c.key === "gp"))
        .map(c => h("div", {}, h("dt", {}, c.key), h("dd", {}, String(c.value))))),
      groups(p.groups, "Nothing in the inventory."));
  },

  features(p) {
    return h("div", { class: "page-body" },
      p.origin.length ? h("dl", { class: "stats" }, p.origin.map(o => h("div", {}, h("dt", {}, o.label), h("dd", {}, o.value)))) : null,
      groups(p.groups, "No features on this sheet."),
      p.languages.length ? section("Languages", h("p", { class: "plain" }, p.languages.join(", "))) : null);
  },

  encounter(p) {
    if ( !p.running ) {
      return h("div", { class: "page-body" },
        h("p", { class: "empty" }, "No encounter is running."),
        h("p", { class: "plain quiet centre" }, "When one starts in the game, the turn order shows here."));
    }
    return h("div", { class: "page-body" },
      h("div", { class: "enc-head" },
        h("h2", { class: "enc-round" }, p.started ? `Round ${p.round}` : "Not started"),
        p.yours ? h("span", { class: "enc-yours" }, "Your turn") : null),
      !p.rows.length ? h("p", { class: "empty" }, "Nobody is in this encounter yet.") : null,
      h("ol", { class: "enc-list" }, p.rows.map(r =>
        h("li", { class: `enc-row${r.active ? " active" : ""}${r.defeated ? " defeated" : ""}${r.hidden ? " unseen" : ""}`,
          dataset: { combatant: r.id }, "aria-current": r.active ? "true" : null },
        h("span", { class: "enc-init", "aria-label": r.initiative === "–" ? "No initiative yet" : `Initiative ${r.initiative}` }, r.initiative),
        h("span", { class: "row-main" },
          h("span", { class: "row-name" }, r.name,
            r.mine ? h("span", { class: "enc-tag" }, "You") : null,
            r.hidden ? h("span", { class: "enc-tag" }, "Hidden") : null,
            r.defeated ? h("span", { class: "enc-tag" }, "Defeated") : null),
          r.conditions ? h("span", { class: "row-meta" }, r.conditions) : null),
        r.hp ? h("span", { class: `enc-hp${r.hp.state ? ` ${r.hp.state}` : ""}`, "aria-label": `Hit points ${r.hp.value} of ${r.hp.max}` },
          h("span", { class: "enc-hp-value" }, String(r.hp.value), h("small", {}, ` / ${r.hp.max}`),
            r.hp.temp ? h("small", { class: "temp" }, ` +${r.hp.temp}`) : null),
          h("span", { class: "hp-bar" }, h("span", { style: `width:${r.hp.pct}%` }))) : null))));
  },

  more(p, ctx) {
    const modes = [["publicroll", "Everyone"], ["gmroll", "GM and me"], ["blindroll", "GM only"], ["selfroll", "Only me"]];
    const tested = (/^13\./.test(p.versions.foundry) && /^5\./.test(p.versions.system)) || (!p.versions.foundry && !p.versions.system);
    return h("div", { class: "page-body" },
      p.characters.length > 1 ? section("Character",
        h("div", { class: "segmented", role: "group" }, p.characters.map(c =>
          actButton("chooseCharacter", { actorId: c.id }, { class: c.id === p.actorId ? "seg on" : "seg", "aria-pressed": String(c.id === p.actorId) }, c.name)))) : null,
      p.bare ? null : section("Rest",
        h("div", { class: "pair" },
          actButton("shortRest", {}, { class: "btn" }, "Short rest"),
          actButton("longRest", {}, { class: "btn" }, "Long rest"))),
      p.bare ? null : section("Who sees my rolls",
        h("div", { class: "segmented", role: "group" }, modes.map(([mode, label]) =>
          actButton("setRollMode", { mode }, { class: p.rollMode === mode ? "seg on" : "seg", "aria-pressed": String(p.rollMode === mode) }, label)))),
      section("Connection",
        h("p", { class: "plain" }, ctx.statusText),
        ctx.serverUrl && h("p", { class: "plain quiet" }, ctx.serverUrl),
        h("div", { class: "pair" },
          h("button", { type: "button", class: "btn", dataset: { host: "reload" } }, "Reconnect"),
          h("button", { type: "button", class: "btn", dataset: { host: "disconnect" } }, "Disconnect")),
        ctx.native && h("button", { type: "button", class: "btn wide", dataset: { host: "changeServer" } }, "Change game address")),
      section("About",
        !tested && h("p", { class: "plain warn" },
          `Built for Foundry 13 with dnd5e 5. This game runs Foundry ${p.versions.foundry || "?"} with dnd5e ${p.versions.system || "?"}, so some things may not work.`),
        p.automation && h("p", { class: "plain" }, "A roll automation module is active in this game, so items show a single Use button."),
        h("p", { class: "plain quiet" }, `Sheet Companion ${ctx.appVersion || "dev"}. Foundry ${p.versions.foundry || "?"}, dnd5e ${p.versions.system || "?"}.`),
        ctx.updateUrl && h("button", { type: "button", class: "btn wide primary", dataset: { host: "update" } }, "Download the new version"),
        h("button", { type: "button", class: "btn wide", dataset: { panel: "log" } }, "Show debug log")));
  }
};
