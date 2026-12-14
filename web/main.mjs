/** Entry point inside the game's pages. Decides what this page is and starts the right part. */
import { getHost } from "./host.mjs";
import { captureLog } from "./bridge/log.mjs";

const host = getHost();
captureLog(host);
const path = location.pathname.replace(/\/+$/, "");

try {
  if ( /\/join$/.test(path) ) {
    const { tweakJoin } = await import("./bridge/join.mjs");
    tweakJoin();
    host.gameState("join");
  }
  else if ( /\/game$/.test(path) ) {
    const { bootGame } = await import("./bridge/boot.mjs");
    await bootGame(host);
  }
  // No world is running: Foundry sends players to its admin pages. The app explains that instead of showing them.
  else if ( /\/(auth|setup|license)$/.test(path) ) host.gameState("closed");
  else host.gameState("other");
} catch (err) {
  console.error("Sheet Companion | failed to start", err);
  host.gameState("failed");
}
