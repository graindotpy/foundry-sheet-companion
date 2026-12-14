/**
 * The phone sheet. mount(rootEl, bridge, host) draws it inside a shadow root (so the game's own styles can't reach it)
 * and keeps it in step with the bridge. It only ever talks to the bridge and the host, never to Foundry.
 */
import { h, actButton } from "./dom.mjs";
import { buildPages } from "../model/sheet.mjs";
import { PAGES } from "./pages.mjs";
import { PANELS } from "./panels.mjs";
import { pageIndexAt, startIndex } from "./pager.mjs";

const STATUS_TEXT = {
  live: "Connected to the game.",
  loading: "Loading the game…",
  offline: "Connection lost. Reconnecting…",
  snapshot: "Showing your last-known sheet while the game loads…"
};
const LONG_PRESS_MS = 450;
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
  const resultEl = h("button", { type: "button", class: "result", dataset: { panel: "rolls" } });
  const scrimEl = h("div", { class: "scrim", dataset: { close: "1" } });
  const panelEl = h("div", { class: "panel", role: "dialog", "aria-modal": "true" });
  const app = h("div", { class: "app" }, headEl, bannerEl, stripEl, pagerEl, toastEl, resultEl, scrimEl, panelEl);
  shadow.append(css, app);

  const remember = {
    get: () => { try { return localStorage.getItem(PAGE_KEY) ?? ""; } catch { return ""; } },
    set: id => { try { localStorage.setItem(PAGE_KEY, id); } catch { /* storage unavailable */ } }
  };
  const state = { pageId: remember.get(), panel: null, rolls: bridge.rolls ?? [], model: buildPages(bridge.sheet) };
  const sections = new Map();
  let toastTimer = null;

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
      h("button", { type: "button", class: p.id === state.pageId ? "tab on" : "tab", dataset: { page: p.id },
        "aria-current": p.id === state.pageId ? "page" : null }, p.title)));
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
      state.pageId = ids[startIndex(ids, state.pageId)] ?? "";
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
    resultEl.replaceChildren(last
      ? h("span", { class: "result-line" }, h("span", { class: "result-total" }, String(last.total)),
        h("span", { class: "row-main" }, h("span", { class: "row-name" }, last.label), h("span", { class: "row-meta" }, last.formula)))
      : h("span", { class: "result-line quiet" }, "Tap a gold number to roll it. Hold it to roll without options."));
  }

  function drawPanel() {
    const open = !!state.panel;
    app.classList.toggle("panel-open", open);
    panelEl.replaceChildren(...(open ? [
      h("button", { type: "button", class: "panel-close", dataset: { close: "1" }, "aria-label": "Close" }, "Close"),
      PANELS[state.panel.type]?.(state.panel, ctx()) ?? ""] : []));
  }

  function drawAll() {
    state.model = buildPages(bridge.sheet);
    drawHead(); drawBanner(); drawPages(); drawStrip(); drawResult(); drawPanel();
  }

  function toast(message, level = "info") {
    toastEl.textContent = message;
    toastEl.className = `toast show ${level}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = "toast"; }, level === "error" ? 6000 : 3500);
  }

  /* ---------- panels ---------- */

  function openPanel(panel) {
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

  function closePanel() {
    if ( !state.panel ) return false;
    state.panel = null;
    drawPanel();
    return true;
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
    const target = event.target.closest?.("[data-key],[data-close],[data-host],[data-act],[data-panel],[data-page]");
    if ( !target ) return;
    const d = target.dataset;
    if ( d.key ) padKey(d.key);
    else if ( d.close ) closePanel();
    else if ( d.host ) hostActions[d.host]?.();
    else if ( d.act ) run(target, false);
    else if ( d.panel === "item" ) openPanel({ type: "item", itemId: d.item });
    else if ( d.panel === "hp" ) openPanel({ type: "hp", entry: "" });
    else if ( d.panel ) openPanel({ type: d.panel });
    else if ( d.page ) goTo(d.page, true);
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
      remember.set(page.id);
      drawStrip();
    }, 80);
  }, { passive: true });

  // Before the stylesheet is in, nothing has a size, so the page and the tab strip are placed again once it is.
  css.addEventListener("load", () => {
    placePager();
    drawStrip();
    // Glides are switched on only after the styled page has been drawn once (see "ready" in styles.css).
    const later = globalThis.requestAnimationFrame ?? (fn => setTimeout(fn, 32));
    later(() => later(() => app.classList.add("ready")));
  });
  const onResize = () => placePager();
  globalThis.addEventListener?.("resize", onResize);

  /* ---------- bridge ---------- */

  const unsubscribe = bridge.subscribe(event => {
    if ( event.type === "sheet" ) drawAll();
    else if ( event.type === "status" ) { drawBanner(); drawPages(); drawPanel(); }
    else if ( event.type === "toast" ) toast(event.message, event.level);
    else if ( event.type === "roll" ) {
      state.rolls = event.rolls ?? [event.roll, ...state.rolls].slice(0, 10);
      drawResult();
      if ( state.panel ) {
        if ( state.panel.type === "rolls" ) drawPanel();
        else toast(`${event.roll.label}: ${event.roll.total}`);
      }
    }
  });

  drawAll();

  return {
    /** The Android back button: close an open panel. Returns whether anything was closed. */
    back: closePanel,
    goTo,
    toast,
    destroy() {
      unsubscribe();
      globalThis.removeEventListener?.("resize", onResize);
      shadow.replaceChildren();
    }
  };
}
