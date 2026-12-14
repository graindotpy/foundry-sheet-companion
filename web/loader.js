/*
 * Sheet Companion loader. The app (and the live test) run this classic script at document start on every page of
 * the game's origin, before Foundry's own scripts. It switches the map off for this client and adds the module
 * entry, which the app serves from its own files at /__sheet_companion__/ on the same origin.
 */
(() => {
  if ( window.__sheetCompanionLoader || (window.top !== window) ) return;
  window.__sheetCompanionLoader = true;
  const path = location.pathname.replace(/\/+$/, "");
  if ( /\/(game|join)$/.test(path) ) {
    // Foundry's "Disable Game Canvas" client setting. Nothing is drawn, so a phone can carry the game.
    // The volume sliders are also this client's own settings: the table's music stays on the desktop.
    try {
      localStorage.setItem("core.noCanvas", "true");
      for ( const key of ["globalPlaylistVolume", "globalAmbientVolume", "globalInterfaceVolume"] ) localStorage.setItem(`core.${key}`, "0");
    } catch (err) { /* storage blocked: the game still loads */ }
  }
  const add = () => {
    if ( document.querySelector("script[data-sheet-companion]") ) return;
    if ( !document.querySelector('meta[name="viewport"]') ) {
      const meta = document.createElement("meta");
      meta.name = "viewport";
      meta.content = "width=device-width, initial-scale=1, viewport-fit=cover";
      (document.head || document.documentElement).appendChild(meta);
    }
    const script = document.createElement("script");
    script.type = "module";
    script.dataset.sheetCompanion = "1";
    script.src = "/__sheet_companion__/main.mjs";
    (document.head || document.documentElement).appendChild(script);
  };
  if ( document.readyState === "loading" ) document.addEventListener("DOMContentLoaded", add, { once: true });
  else add();
})();
