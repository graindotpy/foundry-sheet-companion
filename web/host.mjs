/**
 * The Android shell, as the page sees it. In a plain browser (the live test and the dev preview) a small stand-in
 * backed by localStorage is used instead, so the same code runs in both.
 */
const KEY = "sheet-companion.";

function browserHost() {
  const lines = [];
  const store = { get: k => { try { return localStorage.getItem(KEY + k) ?? ""; } catch { return ""; } },
    set: (k, v) => { try { localStorage.setItem(KEY + k, v); } catch { /* private mode */ } } };
  return {
    native: false,
    getSnapshot: () => store.get("snapshot"),
    saveSnapshot: json => store.set("snapshot", json),
    getServerUrl: () => store.get("serverUrl"),
    getLastServerUrl: () => store.get("lastServerUrl"),
    setServerUrl: url => { const old = store.get("serverUrl"); if ( old ) store.set("lastServerUrl", old); store.set("serverUrl", url); },
    gameState: state => { globalThis.__sheetCompanionState = state; },
    log: line => { lines.push(line); if ( lines.length > 300 ) lines.shift(); },
    getLog: () => lines.join("\n"),
    copyText: text => { try { navigator.clipboard?.writeText(text); } catch { /* not allowed */ } },
    openExternal: url => { globalThis.open?.(url, "_blank"); },
    getAppVersion: () => "dev",
    getUpdateUrl: () => "",
    reload: () => globalThis.location?.reload(),
    disconnect: () => {},
    keepAwake: on => { globalThis.__sheetCompanionAwake = !!on; }
  };
}

function nativeHost(n) {
  const call = (name, ...args) => {
    try { return n[name](...args); } catch (err) { console.error(`Sheet Companion | host.${name} failed`, err); return ""; }
  };
  return {
    native: true,
    getSnapshot: () => call("getSnapshot") || "",
    saveSnapshot: json => call("saveSnapshot", String(json)),
    getServerUrl: () => call("getServerUrl") || "",
    getLastServerUrl: () => call("getLastServerUrl") || "",
    setServerUrl: url => call("setServerUrl", String(url)),
    gameState: state => call("gameState", String(state)),
    log: line => call("log", String(line)),
    getLog: () => call("getLog") || "",
    copyText: text => call("copyText", String(text)),
    openExternal: url => call("openExternal", String(url)),
    getAppVersion: () => call("getAppVersion") || "",
    getUpdateUrl: () => call("getUpdateUrl") || "",
    reload: () => call("reload"),
    disconnect: () => call("disconnect"),
    // An older app has no such call: the screen then simply follows the phone's own timeout.
    keepAwake: on => { if ( typeof n.keepAwake === "function" ) call("keepAwake", !!on); }
  };
}

let host = null;
export function getHost() {
  host ??= globalThis.SheetCompanionHost ? nativeHost(globalThis.SheetCompanionHost) : browserHost();
  return host;
}
