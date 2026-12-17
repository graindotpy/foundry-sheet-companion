/**
 * The phone sheet. mount(rootEl, bridge, host) draws it inside a shadow root (so the game's own styles can't reach it)
 * and keeps it in step with the bridge. It only ever talks to the bridge and the host, never to Foundry.
 */
import { h, actButton } from "./dom.mjs";
import { buildPages } from "../model/sheet.mjs";
import { PAGES } from "./pages.mjs";
import { PANELS } from "./panels.mjs";
import { promptPanel, patchPrompt } from "./prompt.mjs";
import { buildPrompt } from "../model/prompt.mjs";
import { pageIndexAt, startIndex } from "./pager.mjs";

const STATUS_TEXT = {
  live: "Connected to the game.",
  loading: "Loading the game…",
  offline: "Connection lost. Reconnecting…",
  snapshot: "Showing your last-known sheet while the game loads…"
};
const LONG_PRESS_MS = 450;
const PROMPT_TYPING_MS = 450;
const ANSWER_WAIT_MS = 3000;
const PAGE_KEY = "sheet-companion.page";

export function mount(rootEl, bridge, host, opts = {}) {
  const shadow = rootEl.shadowRoot ?? rootEl.attachShadow({ mode: "open" });
  shadow.replaceChildren();
  rootEl.classList.toggle("native", !!host.native);
  const css = h("link", { rel: "stylesheet", href: new URL("./styles.css", import.meta.url).href });
  const headEl = h("header", { class: "head" });
  const bannerEl = h("div", { class: "banner", role: "status" });
  const stripEl = h("nav", { class: "strip", "aria-label": "Pages" });
  const pagerEl = h("main", { class: "pager" });
  const toastEl = h("div", { class: "toast", role: "alert" });
  const outcomeEl = h("button", { type: "button", class: "outcome", dataset: { outcome: "1" } });
  const resultEl = h("button", { type: "button", class: "result", dataset: { panel: "rolls" } });
  const scrimEl = h("div", { class: "scrim", dataset: { close: "1" } });
  const panelEl = h("div", { class: "panel", role: "dialog", "aria-modal": "true" });
  const app = h("div", { class: "app" }, headEl, bannerEl, stripEl, pagerEl, toastEl, resultEl, scrimEl, panelEl, outcomeEl);
  shadow.append(css, app);

  const remember = {
    get: () => { try { return localStorage.getItem(PAGE_KEY) ?? ""; } catch { return ""; } },
    set: id => { try { localStorage.setItem(PAGE_KEY, id); } catch { /* storage unavailable */ } }
  };
  const state = { pageId: remember.get(), panel: null, rolls: bridge.rolls ?? [], model: buildPages(bridge.sheet, bridge.encounter),
    /** dnd5e's roll window, ready to draw as the sheet's own roll box (model/prompt.mjs), and what was entered in it. */
    prompt: buildPrompt(bridge.prompt), promptValues: {},
    /** The results held up at the top of the screen, newest first. */
    outcome: [] };
  const sections = new Map();
  let toastTimer = null;
  let typingTimer = null;
  /** Roll box fields changed since dnd5e was last told. */
  const unsent = new Set();
  let drawnPrompt = null;
  const ctx = () => ({
    model: state.model,
    rolls: state.rolls,
    live: bridge.status === "live",
    native: !!host.native,
    statusText: STATUS_TEXT[bridge.status] ?? "",
    serverUrl: host.getServerUrl?.() || opts.serverUrl || "",
    appVersion: host.getAppVersion?.() || "",
    updateUrl: host.getUpdateUrl?.() || "",
    logText: () => host.getLog?.() || "",
    findRow: id => {
      for ( const page of state.model.pages ) {
        for ( const group of [...(page.groups ?? []), ...(page.levels ?? []).map(l => ({ items: l.spells }))] ) {
          const row = group.items?.find(r => r.id === id);
          if ( row ) return row;
        }
      }
      return null;
    }
  });

  /* ---------- drawing ---------- */

  function drawHead() {
    const { header } = state.model;
    const pct = header.hp.max > 0 ? Math.round(100 * Math.min(1, Math.max(0, header.hp.value / header.hp.max))) : 0;
    const notes = [...header.conditions, ...header.concentration.map(n => `Concentrating on ${n}`)]
      .filter((v, i, all) => all.indexOf(v) === i);
    headEl.classList.toggle("bare", !!header.bare);
    if ( header.bare ) {
      headEl.replaceChildren(h("div", { class: "who" }, h("h1", {}, header.name), header.subtitle && h("p", { class: "sub" }, header.subtitle)));
      return;
    }
    headEl.replaceChildren(
      h("div", { class: "who" },
        h("h1", {}, header.name),
        header.subtitle && h("p", { class: "sub" }, header.subtitle)),
      h("div", { class: "vitals" },
        h("button", { type: "button", class: `hp${header.down ? " down" : pct <= 50 ? " hurt" : ""}`, dataset: { panel: "hp" },
          "aria-label": `Hit points ${header.hp.value} of ${header.hp.max}. Tap to change.` },
        h("span", { class: "hp-label" }, "Hit points"),
        h("span", { class: "hp-value" }, String(header.hp.value), h("small", {}, ` / ${header.hp.max}`),
          header.hp.temp ? h("small", { class: "temp" }, ` +${header.hp.temp}`) : null),
        h("span", { class: "hp-bar" }, h("span", { style: `width:${pct}%` }))),
        h("div", { class: "vital" }, h("span", { class: "vital-label" }, "Armour"), h("span", { class: "vital-value" }, String(header.ac))),
        h("div", { class: "vital" }, h("span", { class: "vital-label" }, "Initiative"),
          actButton("rollInitiative", {}, { class: "chip", dataset: { fast: "1" }, "aria-label": `Roll initiative ${header.init}` }, header.init))),
      // replaceChildren, unlike h(), prints a null as the word "null", so nothing is passed when there is nothing to say.
      ...(notes.length ? [h("p", { class: "conditions" }, notes.join(", "))] : []));
  }

  function drawBanner() {
    app.dataset.status = bridge.status;
    bannerEl.textContent = bridge.status === "live" ? "" : (STATUS_TEXT[bridge.status] ?? "");
  }

  function drawStrip() {
    stripEl.replaceChildren(...state.model.pages.map(p =>
      h("button", { type: "button", class: `tab${p.id === state.pageId ? " on" : ""}${p.started ? " live" : ""}`, dataset: { page: p.id },
        "aria-current": p.id === state.pageId ? "page" : null, "aria-label": p.started ? `${p.title}, in progress` : null }, p.title)));
    const on = stripEl.querySelector(".tab.on");
    if ( on ) stripEl.scrollLeft = on.offsetLeft - (stripEl.clientWidth - on.offsetWidth) / 2;
  }

  function drawPages() {
    const ids = state.model.pages.map(p => p.id);
    const same = (ids.length === sections.size) && ids.every(id => sections.has(id));
    if ( !same ) {
      sections.clear();
      pagerEl.replaceChildren(...state.model.pages.map(p => {
        const el = h("section", { class: "page", dataset: { page: p.id }, "aria-label": p.title });
        sections.set(p.id, el);
        return el;
      }));
      // A login with no character is there for the fight: it opens on the Encounter page, whatever was open last.
      state.pageId = (state.model.header.bare && ids.includes("encounter")) ? "encounter" : (ids[startIndex(ids, state.pageId)] ?? "");
    }
    for ( const page of state.model.pages ) {
      const el = sections.get(page.id);
      const top = el.scrollTop;
      el.replaceChildren(PAGES[page.id]?.(page, ctx()) ?? h("p", { class: "empty" }, "Nothing to show."));
      el.scrollTop = top;
    }
    if ( !same ) placePager();
  }

  function placePager() {
    const index = startIndex(state.model.pages.map(p => p.id), state.pageId);
    pagerEl.scrollLeft = index * pagerEl.clientWidth;
  }

  function drawResult() {
    const last = state.rolls[0];
    resultEl.className = `result${last ? ` ${last.kind}` : ""}${last?.crit ? " crit" : ""}${last?.fumble ? " fumble" : ""}`;
    // With no character there is nothing to roll, so the hint about gold numbers stays away.
    resultEl.hidden = !last && !!state.model.header.bare;
    resultEl.replaceChildren(last
      ? h("span", { class: "result-line" }, h("span", { class: "result-total" }, String(last.total)),
        h("span", { class: "row-main" }, h("span", { class: "row-name" }, last.label), h("span", { class: "row-meta" }, last.formula)))
      : h("span", { class: "result-line quiet" }, "Tap a gold number to roll it. Hold it to roll without options."));
  }

  /** The roll box, when a roll is waiting on the player, sits over whatever panel was open and gives way to it again. */
  function drawPanel() {
    const open = !!(state.prompt || state.panel);
    app.classList.toggle("panel-open", open);
    // The same roll window in a new state (the formula followed a bonus, or the sheet changed under it) is brought up
    // to date where it stands, so the keyboard and what is being typed stay put.
    const p = state.prompt;
    if ( p && (drawnPrompt?.id === p.id) && (drawnPrompt.shape === p.shape) && panelEl.querySelector(".prompt") ) {
      patchPrompt(panelEl, p, state.promptValues);
      return;
    }
    drawnPrompt = p ? { id: p.id, shape: p.shape } : null;
    panelEl.replaceChildren(...(open ? [
      h("button", { type: "button", class: "panel-close", dataset: { close: "1" }, "aria-label": state.prompt ? "Cancel the roll" : "Close" },
        state.prompt ? "Cancel" : "Close"),
      state.prompt ? promptPanel(state.prompt, state.promptValues) : (PANELS[state.panel.type]?.(state.panel, ctx()) ?? "")] : []));
  }

  /** The result card: what was just rolled, large, at the top of the screen, over anything else. */
  function drawOutcome() {
    const [top, ...older] = state.outcome;
    outcomeEl.className = top ? `outcome show ${top.kind}${top.crit ? " crit" : ""}${top.fumble ? " fumble" : ""}` : "outcome";
    outcomeEl.setAttribute("aria-label", top ? `${top.label}: ${top.total}. Tap to put away.` : "");
    const note = r => r.hidden ? "" : r.crit ? "Natural 20" : r.fumble ? "Natural 1" : "";
    outcomeEl.replaceChildren(...(top ? [
      h("span", { class: "outcome-main" },
        h("span", { class: "outcome-total" }, String(top.total)),
        h("span", { class: "row-main" },
          h("span", { class: "outcome-label" }, top.label),
          h("span", { class: "row-meta" }, [note(top), top.formula, top.dice && `(${top.dice})`].filter(Boolean).join("   ")))),
      ...older.map(r => h("span", { class: `outcome-older ${r.kind}${r.crit ? " crit" : ""}${r.fumble ? " fumble" : ""}` },
        h("span", { class: "outcome-older-total" }, String(r.total)),
        h("span", { class: "row-meta" }, [r.label, note(r)].filter(Boolean).join("   "))))] : []));
    // An open panel stops short of the card, so both can be read.
    app.style.setProperty("--outcome-room", top ? `${outcomeEl.offsetHeight + 20}px` : "0px");
  }

  function clearOutcome() {
    if ( !state.outcome.length ) return;
    state.outcome = [];
    drawOutcome();
  }

  /* ---------- the encounter ---------- */

  let turnId = "";
  let awake = false;
  /** The screen stays on while the Encounter page is the one in view and there is an encounter to watch. */
  function keepAwake() {
    const want = (state.pageId === "encounter") && !!bridge.encounter && (bridge.status === "live");
    if ( want === awake ) return;
    awake = want;
    try { host.keepAwake?.(want); } catch { /* an older shell */ }
  }

  /** Bring the combatant whose turn it is to the middle of the Encounter page. Only that page is moved. */
  function showTurn() {
    const section = sections.get("encounter");
    const row = section?.querySelector(".enc-row.active");
    if ( !row ) return;
    const from = section.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    section.scrollTop += (at.top - from.top) - ((section.clientHeight - at.height) / 2);
  }

  function onEncounter() {
    state.model = buildPages(bridge.sheet, bridge.encounter);
    drawPages();
    drawStrip();
    const page = state.model.pages.find(p => p.id === "encounter");
    const now = page?.activeId ?? "";
    if ( now !== turnId ) {
      turnId = now;
      showTurn();
      if ( page?.yours ) toast("Your turn.");
    }
    keepAwake();
  }

  function drawAll() {
    state.model = buildPages(bridge.sheet, bridge.encounter);
    drawHead(); drawBanner(); drawPages(); drawStrip(); drawResult(); drawPanel(); drawOutcome();
    keepAwake();
  }

  function toast(message, level = "info") {
    toastEl.textContent = message;
    toastEl.className = `toast show ${level}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = "toast"; }, level === "error" ? 6000 : 3500);
  }

  /* ---------- panels ---------- */

  function openPanel(panel) {
    // A new box starts with a clean top of the screen: the card belongs to the box (or the roll) before it.
    clearOutcome();
    state.panel = panel;
    drawPanel();
    if ( (panel.type === "item") && (bridge.status === "live") ) {
      bridge.act("describeItem", { itemId: panel.itemId }).then(result => {
        if ( state.panel !== panel ) return;
        panel.html = result.ok ? (result.data?.html ?? "") : "";
        drawPanel();
      });
    }
  }

  /** Close what is on top: the roll box (which cancels that roll and shows the panel under it again), else the panel. */
  function closePanel() {
    if ( state.prompt ) {
      const id = state.prompt.id;
      clearTimeout(typingTimer);
      unsent.clear();
      state.prompt = null;
      state.promptValues = {};
      drawPanel();
      bridge.act("promptCancel", { id });
      return true;
    }
    if ( !state.panel ) {
      // With nothing open, Back puts the result card away before the app steps aside.
      if ( !state.outcome.length ) return false;
      clearOutcome();
      return true;
    }
    state.panel = null;
    drawPanel();
    // The results stayed up for as long as their box was open.
    clearOutcome();
    return true;
  }

  /* ---------- the roll box ---------- */

  function onPrompt(raw) {
    const was = state.prompt;
    const view = buildPrompt(raw);
    state.prompt = view;
    if ( !view ) {
      clearTimeout(typingTimer);
      unsent.clear();
      state.promptValues = {};
      if ( was ) drawPanel();
      return;
    }
    if ( was?.id !== view.id ) {
      clearTimeout(typingTimer);
      unsent.clear();
      state.promptValues = {};
      // A new roll starts with a clean top of the screen, so the last result is not taken for this one's. Inside an
      // item's box the card stays: the to-hit result is wanted while the damage is rolled.
      if ( state.panel?.type !== "item" ) clearOutcome();
    }
    drawPanel();
  }

  /** Pass on what was entered and not yet sent (every such field, in one go), so dnd5e's formulas follow it. */
  function sendPrompt() {
    clearTimeout(typingTimer);
    const names = [...unsent];
    unsent.clear();
    if ( !state.prompt || !names.length ) return;
    bridge.act("promptSet", { id: state.prompt.id, values: Object.fromEntries(names.map(n => [n, state.promptValues[n]])) });
  }

  function setPromptField(el) {
    if ( !state.prompt ) return;
    const name = el.dataset.promptField;
    const values = state.promptValues;
    if ( el.dataset.toggle ) values[name] = el.getAttribute("aria-pressed") !== "true";
    else if ( "value" in el.dataset ) values[name] = el.dataset.value;
    else values[name] = el.value;
    if ( el.tagName !== "INPUT" ) patchPrompt(panelEl, state.prompt, values);
    unsent.add(name);
    sendPrompt();
  }

  async function answerPrompt(button) {
    if ( !state.prompt || panelEl.querySelector('.answer[aria-busy="true"]') ) return;
    // The answer carries everything that was entered, sent or not.
    clearTimeout(typingTimer);
    unsent.clear();
    for ( const b of panelEl.querySelectorAll(".answer") ) b.setAttribute("aria-busy", "true");
    const id = state.prompt.id;
    const free = () => { for ( const b of panelEl.querySelectorAll(".answer") ) b.removeAttribute("aria-busy"); };
    const result = await bridge.act("promptPress", { id, action: button.dataset.promptPress, values: state.promptValues });
    // A refused answer leaves the box open to try again. A taken one closes it from dnd5e's side, as its window
    // closes; should dnd5e keep its window open after all, the box can be answered again.
    if ( !result?.ok ) free();
    else setTimeout(() => { if ( state.prompt?.id === id ) free(); }, ANSWER_WAIT_MS);
  }

  function padKey(key) {
    const panel = state.panel;
    if ( panel?.type !== "hp" ) return;
    if ( key === "C" ) panel.entry = "";
    else if ( key === "⌫" ) panel.entry = panel.entry.slice(0, -1);
    else if ( panel.entry.length < 4 ) panel.entry = (panel.entry + key).replace(/^0+(?=\d)/, "");
    drawPanel();
  }

  /* ---------- input ---------- */

  async function run(button, fast) {
    if ( button.disabled || (button.getAttribute("aria-busy") === "true") ) return;
    let args = {};
    try { args = JSON.parse(button.dataset.args || "{}"); } catch { /* keep {} */ }
    if ( fast ) args.fast = true;
    const closes = button.dataset.closes;
    button.setAttribute("aria-busy", "true");
    if ( closes ) closePanel();
    try { await bridge.act(button.dataset.act, args); }
    finally { button.removeAttribute("aria-busy"); }
  }

  const hostActions = {
    reload: () => (opts.reload ?? host.reload)(),
    disconnect: () => { (opts.disconnect ?? host.disconnect)(); toast("Disconnected. Your login is free for the desktop."); },
    changeServer: () => { host.setServerUrl(""); host.reload(); },
    update: () => host.openExternal(host.getUpdateUrl()),
    copyLog: () => { host.copyText(host.getLog()); toast("Log copied."); }
  };

  let press = null;
  let swallowClick = false;
  const cancelPress = () => { if ( press ) { clearTimeout(press.timer); press = null; } };

  app.addEventListener("pointerdown", event => {
    const button = event.target.closest?.("[data-act][data-fast]");
    cancelPress();
    swallowClick = false;
    if ( !button ) return;
    press = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      press = null;
      swallowClick = true;
      try { navigator.vibrate?.(15); } catch { /* not allowed */ }
      run(button, true);
    }, LONG_PRESS_MS) };
  });
  app.addEventListener("pointermove", event => {
    if ( press && (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) ) cancelPress();
  });
  for ( const type of ["pointerup", "pointercancel", "pointerleave"] ) app.addEventListener(type, cancelPress);
  app.addEventListener("contextmenu", event => event.preventDefault());

  app.addEventListener("click", event => {
    if ( swallowClick ) { swallowClick = false; event.preventDefault(); return; }
    const target = event.target.closest?.("[data-outcome],[data-prompt-press],[data-prompt-field],[data-key],[data-close],[data-host],[data-act],[data-panel],[data-page]");
    if ( !target ) return;
    const d = target.dataset;
    if ( d.outcome ) clearOutcome();
    else if ( d.promptPress ) answerPrompt(target);
    else if ( d.promptField ) { if ( target.tagName === "BUTTON" ) setPromptField(target); }
    else if ( d.key ) padKey(d.key);
    else if ( d.close ) closePanel();
    else if ( d.host ) hostActions[d.host]?.();
    else if ( d.act ) run(target, false);
    else if ( d.panel === "item" ) openPanel({ type: "item", itemId: d.item });
    else if ( d.panel === "hp" ) openPanel({ type: "hp", entry: "" });
    else if ( d.panel ) openPanel({ type: d.panel });
    else if ( d.page ) goTo(d.page, true);
  });

  // Typing in the roll box: the formula follows after a pause, and at once when a list choice is made.
  panelEl.addEventListener("input", event => {
    const el = event.target.closest?.("input[data-prompt-field]");
    if ( !el || !state.prompt ) return;
    state.promptValues[el.dataset.promptField] = el.value;
    unsent.add(el.dataset.promptField);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(sendPrompt, PROMPT_TYPING_MS);
  });
  panelEl.addEventListener("change", event => {
    const el = event.target.closest?.("select[data-prompt-field]");
    if ( el ) setPromptField(el);
  });
  // The keyboard opening leaves the box less room: the field being typed in is kept in view, clear of the answers.
  const showField = () => {
    const el = shadow.activeElement;
    if ( el?.matches?.("input[data-prompt-field]") ) el.scrollIntoView({ block: "nearest" });
  };
  panelEl.addEventListener("focusin", () => setTimeout(showField, 50));
  panelEl.addEventListener("keydown", event => {
    // "Done" on the phone's keyboard puts the keyboard away. It never rolls: the answers are the buttons.
    if ( (event.key === "Enter") && event.target.matches?.("input[data-prompt-field]") ) { event.preventDefault(); event.target.blur(); }
  });

  function goTo(pageId, smooth) {
    const index = state.model.pages.findIndex(p => p.id === pageId);
    if ( index < 0 ) return;
    pagerEl.scrollTo({ left: index * pagerEl.clientWidth, behavior: smooth ? "smooth" : "instant" });
  }

  let scrollTimer = null;
  pagerEl.addEventListener("scroll", () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const page = state.model.pages[pageIndexAt(pagerEl.scrollLeft, pagerEl.clientWidth, state.model.pages.length)];
      if ( !page || (page.id === state.pageId) ) return;
      state.pageId = page.id;
      if ( !state.model.header.bare ) remember.set(page.id);
      drawStrip();
      keepAwake();
      if ( page.id === "encounter" ) showTurn();
      // Moving on to another page puts away a result that has no box holding it up.
      if ( !state.panel && !state.prompt ) clearOutcome();
    }, 80);
  }, { passive: true });

  // Before the stylesheet is in, nothing has a size, so the page and the tab strip are placed again once it is.
  css.addEventListener("load", () => {
    placePager();
    drawStrip();
    showTurn();
    // Glides are switched on only after the styled page has been drawn once (see "ready" in styles.css).
    const later = globalThis.requestAnimationFrame ?? (fn => setTimeout(fn, 32));
    later(() => later(() => app.classList.add("ready")));
  });
  const onResize = () => { placePager(); setTimeout(showField, 50); };
  globalThis.addEventListener?.("resize", onResize);

  /* ---------- bridge ---------- */

  const unsubscribe = bridge.subscribe(event => {
    if ( event.type === "sheet" ) drawAll();
    else if ( event.type === "status" ) { drawBanner(); drawPages(); drawPanel(); keepAwake(); }
    else if ( event.type === "encounter" ) onEncounter();
    else if ( event.type === "toast" ) toast(event.message, event.level);
    else if ( event.type === "prompt" ) onPrompt(event.prompt);
    else if ( event.type === "roll" ) {
      state.rolls = event.rolls ?? [event.roll, ...state.rolls].slice(0, 10);
      drawResult();
      if ( (state.panel?.type === "rolls") && !state.prompt ) drawPanel();
      // Rolls made from this phone go up on the card. One made on the desktop only joins the list of last rolls.
      if ( event.own ) {
        // While an item's box is open its rolls collect (to hit, then damage). Otherwise the card shows the one roll.
        state.outcome = state.panel?.type === "item" ? [event.roll, ...state.outcome].slice(0, 3) : [event.roll];
        drawOutcome();
      }
    }
  });

  drawAll();
  turnId = state.model.pages.find(p => p.id === "encounter")?.activeId ?? "";

  return {
    /** The Android back button: close an open panel. Returns whether anything was closed. */
    back: closePanel,
    goTo,
    toast,
    destroy() {
      unsubscribe();
      if ( awake ) { try { host.keepAwake?.(false); } catch { /* an older shell */ } }
      globalThis.removeEventListener?.("resize", onResize);
      shadow.replaceChildren();
    }
  };
}
