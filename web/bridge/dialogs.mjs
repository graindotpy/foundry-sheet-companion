/**
 * dnd5e's own windows (roll options, casting choices, rests) reused on the phone.
 * While the sheet is running an action, any window Foundry opens is lifted above the sheet as a bottom panel.
 * Windows opened at any other time (a module's welcome message, say) stay covered by the sheet.
 */
const GRACE_MS = 1500;
const LIFTED = "sheet-companion-lifted";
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

export function installDialogs({ doc = document, onToast } = {}) {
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
  const lift = el => {
    if ( !(el instanceof Element) || !el.matches(WINDOW) || el.closest("#interface, #sheet-companion-root") ) return;
    el.classList.add(LIFTED);
  };

  new MutationObserver(records => {
    const wanted = (active > 0) || (lifted().length > 0);
    for ( const record of records ) {
      if ( wanted ) record.addedNodes.forEach(lift);
    }
    sync();
  }).observe(doc.body, { childList: true });

  /** Close the top lifted window the way its own close button would. */
  const closeTop = () => {
    const el = lifted().at(-1);
    if ( !el ) return false;
    const app = globalThis.foundry?.applications?.instances?.get?.(el.id)
      ?? Object.values(globalThis.ui?.windows ?? {}).find(w => w.element?.[0] === el);
    if ( app?.close ) app.close();
    else (el.querySelector('[data-action="close"], .header-control.close, .close') ?? el).click?.();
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
    get open() { return lifted().length > 0; }
  };
}
