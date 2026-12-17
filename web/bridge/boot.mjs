/** Starts the sheet on the game page: last-known sheet first, then the live one once Foundry is ready. */
import { mount } from "../ui/app.mjs";
import { LiveBridge } from "./live-bridge.mjs";
import { SnapshotBridge } from "./snapshot-bridge.mjs";
import { createFoundryEnv } from "./foundry-env.mjs";
import { installDialogs } from "./dialogs.mjs";
import { installGuard, standDownGM, leaveMigration } from "./guard.mjs";

const READY_TIMEOUT_MS = 180000;

/** @param {Function} [early]  Called on every look until the game is ready (and once more when it is). */
function foundryReady(early) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      try { early?.(); } catch { /* the game is not that far yet */ }
      if ( globalThis.game?.ready === true ) return resolve();
      if ( Date.now() - started > READY_TIMEOUT_MS ) return reject(new Error("The game did not finish loading."));
      setTimeout(tick, 50);
    };
    tick();
  });
}

export async function bootGame(host) {
  host.gameState("loading");
  const root = document.createElement("div");
  root.id = "sheet-companion-root";
  // Inside <body>, not beside it: Foundry's body is its own layer, so dnd5e's windows could never rise above a sheet
  // that sat outside it.
  document.body.appendChild(root);

  let saved = null;
  try { saved = JSON.parse(host.getSnapshot() || "null"); } catch { saved = null; }
  const waiting = new SnapshotBridge(saved, { status: saved ? "snapshot" : "loading" });
  let ui = mount(root, waiting, host, { serverUrl: location.origin, reload: () => location.reload() });
  globalThis.__sheetCompanion = { back: () => ui.back() };

  // A GM login stands down as the game's GM as soon as Foundry knows who is logged in, which is before the game is
  // ready: what Foundry and dnd5e do for "the active GM" while they start up is the desktop's to do as well.
  // The same goes for dnd5e's update of the world's data after a system upgrade: left to the desktop. The two guard
  // against different things, so neither waits on the other.
  let stoodDown = false;
  let stoodDownAt = "";
  let tried = false;
  let heldAt = "";
  let dataUpdateWaiting = false;
  const standDown = when => {
    const game = globalThis.game;
    if ( !game?.user?.isGM || !game.users ) return;
    if ( !heldAt ) {
      heldAt = when;
      dataUpdateWaiting = leaveMigration({ user: game.user, system: game.system, world: game.world, settings: game.settings });
    }
    if ( tried ) return;
    tried = true;
    stoodDown = standDownGM({ user: game.user, users: game.users });
    if ( stoodDown ) stoodDownAt = when;
  };
  // Foundry's "setup" hook is the first moment it knows who is logged in; the looks below are the fallback.
  try { globalThis.Hooks?.once?.("setup", () => standDown("setup")); } catch { /* no hooks yet: the looks below do it */ }
  try { await foundryReady(() => standDown(globalThis.game?.ready === true ? "ready" : "starting")); }
  catch (err) {
    waiting.setStatus("offline");
    ui.toast(err.message, "error");
    host.gameState("failed");
    throw err;
  }

  const game = globalThis.game;
  const env = createFoundryEnv();
  const bridge = new LiveBridge(env);
  const dialogs = installDialogs({ onToast: (message, level) => bridge.toast(message, level), onPrompt: prompt => bridge.setPrompt(prompt) });
  env.prompt = dialogs.prompt;
  env.actionStart = () => dialogs.start();
  env.actionEnd = () => dialogs.end();
  standDown("ready");
  const guarded = installGuard({ socket: game.socket, getUsers: () => game.users.contents, userId: game.user.id, every: !!game.user.isGM });
  console.warn(`Sheet Companion | ready: Foundry ${game.version}, ${game.system?.id} ${game.system?.version}, same-user guard ${guarded ? "on" : "off"}${game.user.isGM ? `, GM duties ${stoodDown ? `left to the desktop (from ${stoodDownAt})` : "NOT stood down"}` : ""}`);

  let saveTimer = null;
  bridge.subscribe(event => {
    if ( event.type !== "sheet" ) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { host.saveSnapshot(JSON.stringify(event.sheet)); } catch { /* too big or blocked */ } }, 1500);
  });
  bridge.start();

  ui.destroy();
  ui = mount(root, bridge, host, {
    serverUrl: location.origin,
    reload: () => location.reload(),
    disconnect: () => {
      bridge.setStatus("offline");
      if ( host.native ) host.disconnect();
      else game.socket.disconnect();
    }
  });
  globalThis.__sheetCompanion = { bridge, back: () => dialogs.back() || ui.back(), guarded, stoodDown, stoodDownAt, heldAt, dataUpdateWaiting };
  if ( !env.getActor() && !env.isGM ) ui.toast("No character is assigned to you in this game. Ask your GM to assign one.", "warn");
  // Too late to hold it back (the sheet loaded after the game was ready): dnd5e has started the update on this phone.
  if ( dataUpdateWaiting && (heldAt === "ready") ) ui.toast("dnd5e is updating this game's data from the phone. Keep the app open until it has finished.", "error");
  else if ( dataUpdateWaiting ) ui.toast("This game's data is waiting for an update after a dnd5e upgrade. Open the game on the desktop to run it: the phone leaves it alone.", "warn");

  // A dropped connection can miss changes, so once it is back the game is reloaded to be sure of the sheet.
  game.socket.on("disconnect", () => bridge.setStatus("offline"));
  game.socket.io?.on?.("reconnect", () => location.reload());
  quietFoundry();
  host.gameState("live");
}

/**
 * Foundry's own screen is hidden behind the sheet, but it still takes the keyboard focus (the chat box, on load),
 * which would open the phone's keyboard over the sheet. Its interface is switched off for input; the windows dnd5e
 * opens for a roll live outside it and are untouched.
 */
function quietFoundry() {
  for ( const el of document.querySelectorAll("#interface, #sidebar, #chat-notifications") ) el.inert = true;
  const active = document.activeElement;
  if ( active && (active !== document.body) && !active.closest?.(".sheet-companion-lifted, #sheet-companion-root") ) active.blur?.();
}
