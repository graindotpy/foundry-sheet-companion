/**
 * dnd5e's own windows (roll options, casting choices, rests) reused on the phone.
 * While the sheet is running an action, any window Foundry opens is put to use: a roll window is kept out of sight
 * and shown as the sheet's own roll box (see prompts.mjs); any other window is lifted above the sheet as a bottom
 * panel. Windows opened at any other time (a module's welcome message, say) stay covered by the sheet.
 */
import { isRollPrompt, readPrompt, fillPrompt, pressPrompt } from "./prompts.mjs";

const GRACE_MS = 1500;
const LIFTED = "sheet-companion-lifted";
const MIRRORED = "sheet-companion-mirrored";
const UNREADABLE_MS = 500;
const WINDOW = ".application, .app.window-app, dialog";

const CSS = `
html.sheet-companion, html.sheet-companion body { overflow: hidden !important; }
#sheet-companion-scrim { position: fixed; inset: 0; z-index: 2147483500; background: rgba(10, 12, 24, 0.6); display: none; }
html.sheet-companion-dialog #sheet-companion-scrim { display: block; }
.${LIFTED} {
  position: fixed !important; inset: auto 0 0 0 !important; width: 100% !important; max-width: 100% !important;
  min-width: 0 !important; height: auto !important; max-height: 86vh !important; margin: 0 !important;
  transform: none !important; z-index: 2147483600 !important; border-radius: 16px 16px 0 0 !important;
  overflow: auto !important; font-size: 16px !important; box-sizing: border-box !important;
}
.${LIFTED} .window-content { max-height: none !important; overflow: visible !important; }
.${LIFTED} .window-resize-handle, .${LIFTED} .window-resizable-handle { display: none !important; }
.${LIFTED} { --checkbox-size: 24px; }
.${LIFTED} .window-header { gap: 8px !important; padding-inline: 12px 4px !important; }
/* dnd5e lays the title over the whole header (position: absolute), so it is kept clear of the icon and the X from inside. */
.${LIFTED} .window-header .window-title {
  min-width: 0 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important;
  padding-inline: 48px !important; box-sizing: border-box !important; font-size: 19px !important;
}
.${LIFTED} .window-header .header-control { flex: 0 0 44px !important; width: 44px !important; min-width: 44px; }
/* A roll window the sheet shows in its own way: still there for dnd5e to work in, but never seen or touched.
   Its opacity is left alone: Foundry fades a window out as it closes and waits for that fade to end. */
.${MIRRORED} { position: fixed !important; left: -10000px !important; top: 0 !important; visibility: hidden !important; pointer-events: none !important; }
.${LIFTED} button, .${LIFTED} select, .${LIFTED} input:not([type="checkbox"]):not([type="radio"]) { min-height: 44px; font-size: 16px; }
`;

const SIZE_KEYS = ["ERROR.RESOLUTION.Scale", "ERROR.RESOLUTION.Window", "ERROR.RESOLUTION.Screen"];

/**
 * Foundry's "this window is too small" complaint (keys ERROR.RESOLUTION.*). It is raised again after every change of
 * the window's size, which on a phone is every time the keyboard opens or closes, and a phone can do nothing about it.
 * @param {*} message       What Foundry was asked to show: normally the translation key itself, else ready text.
 * @param {string} text     The same as plain, translated text.
 * @param {object} [i18n]   Foundry's game.i18n.
 */
export function isSizeComplaint(message, text, i18n) {
  if ( String(message?.message ?? message).startsWith("ERROR.RESOLUTION.") ) return true;
  for ( const key of SIZE_KEYS ) {
    let template = "";
    try { template = String(i18n?.localize?.(key) ?? ""); } catch { template = ""; }
    if ( !template || (template === key) ) continue;
    const parts = template.replace(/<[^>]*>/g, " ").trim().split(/\{[^}]*\}/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
    if ( parts.some(p => p.length > 8) && new RegExp(`^${parts.join(".*")}$`, "s").test(String(text).trim()) ) return true;
  }
  return false;
}

export function installDialogs({ doc = document, onToast, onPrompt } = {}) {
  let active = 0;
  const style = doc.createElement("style");
  style.id = "sheet-companion-page-style";
  style.textContent = CSS;
  doc.head.appendChild(style);
  doc.documentElement.classList.add("sheet-companion");
  const scrim = doc.createElement("div");
  scrim.id = "sheet-companion-scrim";
  doc.body.appendChild(scrim);

  const lifted = () => [...doc.querySelectorAll(`.${LIFTED}`)];
  const sync = () => doc.documentElement.classList.toggle("sheet-companion-dialog", lifted().length > 0);
  /** Roll windows the player has called off: on their way out, and no longer anything to show. */
  const dismissed = new WeakSet();
  const mirrored = () => [...doc.querySelectorAll(`.${MIRRORED}`)].filter(el => !dismissed.has(el));
  const lift = el => {
    if ( !(el instanceof Element) || !el.matches(WINDOW) || el.closest("#interface, #sheet-companion-root") ) return;
    if ( onPrompt && isRollPrompt(el) ) watch(el);
    else el.classList.add(LIFTED);
  };

  /* ---------- a roll window shown as the sheet's own roll box ---------- */

  let told = "null";
  let telling = null;
  /** Tell the sheet what the roll window (the newest, if dnd5e has two open) offers now, or that it has gone. */
  const tell = () => {
    telling = null;
    const el = mirrored().at(-1);
    let prompt = null;
    try { prompt = el ? readPrompt(el) : null; } catch (err) { console.error("Sheet Companion | could not read the roll window", err); }
    if ( el && !prompt?.buttons?.length ) {
      // Its contents may still be on their way. After that, a window that can't be read, or that offers nothing
      // to press, is shown as it is instead.
      if ( Date.now() - (watchers.get(el)?.since ?? 0) < UNREADABLE_MS ) return soon();
      watchers.get(el)?.watcher.disconnect();
      watchers.delete(el);
      el.classList.replace(MIRRORED, LIFTED);
      sync();
      return tell();
    }
    const json = JSON.stringify(prompt);
    if ( json === told ) return;
    told = json;
    onPrompt(prompt);
  };
  const soon = () => { telling ??= setTimeout(tell, 20); };
  const watchers = new Map();
  /** dnd5e redraws the window as choices are made (the formula follows the bonus), so every change is read again. */
  const watch = el => {
    el.classList.add(MIRRORED);
    const watcher = new MutationObserver(soon);
    watcher.observe(el, { childList: true, subtree: true, characterData: true });
    watchers.set(el, { watcher, since: Date.now() });
    soon();
  };
  const current = id => {
    const el = mirrored().at(-1);
    return el && (!id || !el.id || (el.id === id)) ? el : null;
  };

  new MutationObserver(records => {
    const wanted = (active > 0) || (lifted().length > 0) || (mirrored().length > 0);
    for ( const record of records ) {
      if ( wanted ) record.addedNodes.forEach(lift);
      record.removedNodes.forEach(el => {
        const watched = watchers.get(el);
        if ( !watched ) return;
        watched.watcher.disconnect();
        watchers.delete(el);
        soon();
      });
    }
    sync();
  }).observe(doc.body, { childList: true });

  /** Close a window the way its own close button would. */
  const close = el => {
    const app = globalThis.foundry?.applications?.instances?.get?.(el.id)
      ?? Object.values(globalThis.ui?.windows ?? {}).find(w => w.element?.[0] === el);
    if ( app?.close ) app.close();
    else (el.querySelector('[data-action="close"], .header-control.close, .close') ?? el).click?.();
  };
  /** Close the top lifted window. */
  const closeTop = () => {
    const el = lifted().at(-1);
    if ( !el ) return false;
    close(el);
    return true;
  };
  scrim.addEventListener("click", closeTop);

  // Foundry's own messages ("no spell slots left") shown on the sheet while an action runs.
  const notes = globalThis.ui?.notifications;
  if ( notes?.notify && onToast ) {
    const original = notes.notify.bind(notes);
    notes.notify = (message, type = "info", options = {}) => {
      if ( active > 0 ) {
        try {
          const i18n = globalThis.game?.i18n;
          const text = options?.format ? i18n.format(message, options.format) : options?.localize ? i18n.localize(message) : message;
          const plain = String(text?.message ?? text).replace(/<[^>]*>/g, " ").trim();
          if ( !isSizeComplaint(message, plain, i18n) ) onToast(plain, type === "warning" ? "warn" : type);
        } catch (err) { /* fall through to Foundry's own */ }
      }
      return original(message, type, options);
    };
  }

  return {
    start() { active++; },
    /** dnd5e opens some follow-up windows (the attack roll after an attack is used) just after the call returns. */
    end() { setTimeout(() => { active = Math.max(0, active - 1); }, GRACE_MS); },
    back: closeTop,
    get open() { return lifted().length > 0; },
    /** The sheet's own roll box answering dnd5e's hidden roll window. `id` names the window the answer is for. */
    prompt: {
      set({ id, values } = {}) {
        const el = current(id);
        return !!el && fillPrompt(el, values);
      },
      press({ id, action, values } = {}) {
        const el = current(id);
        if ( !el ) throw new Error("That roll is no longer waiting.");
        fillPrompt(el, values);
        // What dnd5e says or opens as the roll goes through belongs to this answer, like any other action's.
        active++;
        setTimeout(() => { active = Math.max(0, active - 1); }, GRACE_MS);
        if ( !pressPrompt(el, action) ) throw new Error("That choice is no longer offered.");
        return true;
      },
      cancel({ id } = {}) {
        const el = current(id);
        if ( !el ) return false;
        // Foundry takes a moment to fade a window out. Whatever it still redraws meanwhile is not shown again.
        dismissed.add(el);
        close(el);
        soon();
        return true;
      }
    }
  };
}
