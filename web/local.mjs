/**
 * The local page: shown by the app before the game is up. It asks for the game address on first run, shows the
 * last-known sheet while the game loads, and explains a failed connection. The same page is the dev preview
 * (`npm run preview`), where ?preview=1 mounts the sheet on a canned character with a pretend bridge.
 */
import { getHost } from "./host.mjs";
import { mount } from "./ui/app.mjs";
import { SnapshotBridge } from "./bridge/snapshot-bridge.mjs";
import { normaliseAddress } from "./model/address.mjs";

const host = getHost();
const params = new URLSearchParams(location.search);
const form = document.getElementById("setup");
const input = document.getElementById("address");
const errorEl = document.getElementById("setup-error");
const retry = document.getElementById("retry");
const root = document.getElementById("sheet-companion-local");
let ui = null;

const FIRST = { title: document.getElementById("setup-title").textContent, text: document.getElementById("setup-text").textContent };

function showSetup({ title, text, error, canRetry, retryLabel, notice } = {}) {
  ui?.destroy();
  ui = null;
  root.hidden = true;
  form.classList.add("show");
  // A notice only offers the one way on (reconnect); the address stays as it is.
  form.classList.toggle("notice", !!notice);
  document.getElementById("setup-title").textContent = title ?? FIRST.title;
  document.getElementById("setup-text").textContent = text ?? FIRST.text;
  errorEl.textContent = error ?? "";
  retry.hidden = !canRetry;
  retry.textContent = retryLabel ?? "Try again";
  input.value = host.getServerUrl() || input.value || host.getLastServerUrl?.() || "";
}

function showSnapshot() {
  let sheet = null;
  try { sheet = JSON.parse(host.getSnapshot() || "null"); } catch { sheet = null; }
  form.classList.remove("show");
  root.hidden = false;
  ui?.destroy();
  ui = mount(root, new SnapshotBridge(sheet, { status: sheet ? "snapshot" : "loading" }), host);
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const url = normaliseAddress(input.value);
  if ( !url ) {
    errorEl.textContent = "That doesn't look like a game address. It should look like foundry.example.com or 192.168.1.5:30000.";
    return;
  }
  host.setServerUrl(url);
  host.reload();
});
retry.addEventListener("click", () => host.reload());

/** Called by the app when the game could not be reached. */
globalThis.sheetCompanionLocal = {
  showError(message) {
    showSetup({ title: "Can't reach the game", text: "Check the address and that the game is running, then try again.",
      error: String(message ?? ""), canRetry: true });
  },
  showSetup: () => showSetup(),
  /** Called by the app after "Disconnect", or when it let go of the game after a while in the background. */
  showDisconnected() {
    showSetup({ title: "Disconnected", text: "Your login is free for the desktop. Reconnect when you want your sheet back.",
      canRetry: true, retryLabel: "Reconnect", notice: true });
  },
  showSnapshot,
  back: () => ui?.back() ?? false
};

if ( params.has("preview") ) {
  const { startPreview } = await import("./preview.mjs");
  form.classList.remove("show");
  ui = await startPreview(root, host, params);
}
else if ( params.get("state") === "error" ) globalThis.sheetCompanionLocal.showError(params.get("message"));
else if ( params.get("state") === "disconnected" ) globalThis.sheetCompanionLocal.showDisconnected();
else if ( !host.getServerUrl() ) showSetup();
else showSnapshot();
