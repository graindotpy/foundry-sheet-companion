/**
 * Foundry's join page, made usable on a phone and for a user who is already connected on the desktop.
 * Foundry greys out a connected user in the list; that is only in the page, and the server accepts the login.
 */
const CSS = `
html, body { height: auto !important; min-height: 100% !important; overflow: auto !important; }
body.sheet-companion-join { font-size: 16px; }
body.sheet-companion-join #join-game, body.sheet-companion-join .join-game, body.sheet-companion-join main {
  display: flex !important; flex-direction: column !important; align-items: stretch !important;
  width: 100% !important; max-width: 100% !important; height: auto !important; min-width: 0 !important;
  position: static !important; transform: none !important; margin: 0 !important; padding: 12px !important; gap: 12px !important;
  box-sizing: border-box !important;
}
body.sheet-companion-join .application, body.sheet-companion-join section, body.sheet-companion-join form {
  width: 100% !important; max-width: 100% !important; min-width: 0 !important; position: static !important;
  transform: none !important; box-sizing: border-box !important; height: auto !important;
}
body.sheet-companion-join #join-game-setup, body.sheet-companion-join #world-description,
body.sheet-companion-join .setup-footer, body.sheet-companion-join #setup-authentication { display: none !important; }
/* Foundry's standing "needs a 1024 by 768 window" notice would sit on top of the form. Passing notices (a wrong password) still show. */
body.sheet-companion-join #notifications .notification.permanent { display: none !important; }
body.sheet-companion-join #notifications { top: auto !important; bottom: 12px !important; left: 12px !important; right: 12px !important; width: auto !important; }
body.sheet-companion-join #main-header {
  position: static !important; height: auto !important; min-height: 0 !important; margin: 0 !important;
  padding: 20px 12px 0 !important; overflow: visible !important; flex: none !important;
}
body.sheet-companion-join #main-header h1 {
  font-size: 28px !important; line-height: 1.25 !important; margin: 0 !important; padding: 0 !important;
  white-space: normal !important; overflow: visible !important; height: auto !important; position: static !important;
}
body.sheet-companion-join select, body.sheet-companion-join input, body.sheet-companion-join button {
  min-height: 48px !important; font-size: 16px !important;
}
`;

/** Make every user in the list selectable again. Returns how many were greyed out. */
export function enableUsers(doc = document) {
  let count = 0;
  for ( const option of doc.querySelectorAll('select[name="userid"] option[disabled]') ) {
    if ( !option.value ) continue; // the empty placeholder stays as it is
    option.disabled = false;
    count++;
  }
  return count;
}

export function tweakJoin(doc = document) {
  const style = doc.createElement("style");
  style.id = "sheet-companion-join-style";
  style.textContent = CSS;
  doc.head.appendChild(style);
  doc.body.classList.add("sheet-companion-join");
  enableUsers(doc);
  // Foundry redraws the list whenever someone connects or leaves, so keep it enabled.
  new MutationObserver(() => enableUsers(doc)).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
}
