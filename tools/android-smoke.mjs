/**
 * Dev smoke test of the Android shell on an emulator or a phone with USB debugging, against the pretend game
 * (tools/fake-game.mjs). It proves the shell's own work: the setup page, adding the loader before the page's
 * scripts, serving the sheet at /__sheet_companion__/, the host calls, back, the saved sheet and login across a
 * restart, disconnect, and the error page. It needs adb on the PATH (or ANDROID_HOME) and Playwright.
 *
 *   node tools/android-smoke.mjs [path/to/app.apk]
 *
 * On an emulator the host's 127.0.0.1 is 10.0.2.2. On a real phone the test uses `adb reverse`, so the phone's own
 * 127.0.0.1 leads back to this computer over the USB cable. Env: GAME_HOST and GAME_PORT to override, SLOW=<n> to
 * stretch every wait, KEEP=1 to leave the app installed afterwards, GATE=1 to put a username and password in front of
 * the pretend game, PKG=<id> for a build with another id. The app's data is wiped at the start. A debug build has its
 * own id (…sheetcompanion.debug), so the released app on the same phone is left alone.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { startFakeGame } from "./fake-game.mjs";

/** Playwright, or playwright-core from the live-test folder on the PC (PLAYWRIGHT_FROM names a folder that has node_modules). */
function loadPlaywright() {
  const bases = [import.meta.url, process.env.PLAYWRIGHT_FROM && pathToFileURL(join(process.env.PLAYWRIGHT_FROM, "x.js")).href,
    pathToFileURL(join(homedir(), "Documents/FoundryKeeper/live-test/x.js")).href].filter(Boolean);
  for ( const base of bases ) for ( const name of ["playwright", "playwright-core"] ) {
    try { return createRequire(base)(name); } catch (err) { /* try the next place */ }
  }
  throw new Error("Playwright not found. Install it, or set PLAYWRIGHT_FROM to a folder whose node_modules has playwright-core.");
}
const { _android: android } = loadPlaywright();
const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));
const APK = resolve(process.argv[2] ?? join(REPO, "android/app/build/outputs/apk/debug/app-debug.apk"));
// A debug build has its own id, so it installs beside the released app. PKG=<id> overrides the guess from the file name.
const PKG = process.env.PKG ?? (/release/.test(APK) ? "uk.co.grainserver.sheetcompanion" : "uk.co.grainserver.sheetcompanion.debug");
const ACTIVITY = `${PKG}/uk.co.grainserver.sheetcompanion.MainActivity`;
// GATE=1 puts a username and password (HTTP Basic) in front of the pretend game, to prove the app's own prompt.
const GATE = process.env.GATE ? { user: "gatekeeper", password: "open sesame" } : null;
const SHOTS = join(REPO, ".shots", "android");
const SLOW = Number(process.env.SLOW ?? 1); // raise on an emulator without hardware acceleration
const adbBin = process.env.ADB ?? (process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, "platform-tools", "adb") : "adb");
const adb = (...args) => execFileSync(adbBin, args, { encoding: "utf8", timeout: 240000 * SLOW });
const sleep = ms => new Promise(r => setTimeout(r, ms * SLOW));
const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`); };
const info = (name, detail) => console.log(`INFO  ${name}  ${detail}`);

if ( !existsSync(APK) ) { console.error(`No APK at ${APK}. Build one first: cd android && ./gradlew assembleDebug`); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });

const game = await startFakeGame({ login: true, port: Number(process.env.GAME_PORT ?? 0), gate: GATE });
let address = "";
let reversed = false;
let device;
try {
  [device] = await android.devices();
  if ( !device ) throw new Error("No Android device. Start an emulator or plug in a phone with USB debugging.");
  const emulator = device.serial().startsWith("emulator-");
  if ( !process.env.GAME_HOST && !emulator ) { adb("-s", device.serial(), "reverse", `tcp:${game.port}`, `tcp:${game.port}`); reversed = true; }
  address = `${process.env.GAME_HOST ?? (emulator ? "10.0.2.2" : "127.0.0.1")}:${game.port}`;
  device.setDefaultTimeout(60000 * SLOW);
  info("device", `${device.model()} (${device.serial()}), WebView ${adb("shell", "dumpsys", "webviewupdate").match(/Current WebView package[^\n]*/)?.[0] ?? "?"}`);

  adb("install", "-r", APK);
  adb("shell", "pm", "clear", PKG);
  const launch = () => adb("shell", "am", "start", "-n", ACTIVITY);
  const shot = async name => writeFileSync(join(SHOTS, `${name}.png`), await device.screenshot());
  /** The two web views as Playwright pages. The local one lives on the app's own pretend address. */
  let context = null;
  const pages = async () => {
    if ( !context ) {
      const view = await device.webView({ pkg: PKG });
      context = (await view.page()).context();
    }
    const all = context.pages();
    return { local: all.find(p => p.url().includes("appassets.androidplatform.net")), game: all.find(p => p.url().includes(address)), all };
  };
  const until = async (what, fn, ms = 60000) => {
    const end = Date.now() + (ms * SLOW);
    let last;
    while ( Date.now() < end ) {
      try { last = await fn(); if ( last ) return last; } catch (err) { last = null; }
      await sleep(500 / SLOW);
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  /** Which web view is in front, from the activity's own view list (flags start "V" visible or "G" gone). The local one is added last. */
  const front = () => {
    const views = adb("shell", "dumpsys", "activity", ACTIVITY).split("\n").filter(l => /android\.webkit\.WebView\{/.test(l));
    const localGone = /WebView\{[0-9a-f]+ G/.test(views.at(-1) ?? "");
    return views.length < 2 ? `unknown (${views.length} views)` : (localGone ? "game" : "local");
  };

  /* ---------- first run ---------- */
  launch();
  const local = await until("the setup page", async () => (await pages()).local);
  await local.waitForSelector("#setup.show");
  check("first run: the app asks for the game address", (await local.locator("#setup-title").innerText()).includes("Where is your game"));
  check("first run: the app reports its version", /^\d+\.\d+\.\d+(-test)?$/.test(await local.evaluate(() => globalThis.SheetCompanionHost.getAppVersion())),
    await local.evaluate(() => globalThis.SheetCompanionHost.getAppVersion()));
  await shot("1-setup");
  await local.fill("#address", "not an address");
  await local.locator("#connect").click();
  check("first run: a bad address is refused with a reason", (await local.locator("#setup-error").innerText()).length > 10);
  await local.fill("#address", address);
  await local.locator("#connect").click();

  /* ---------- the address's own login, when it has one ---------- */
  if ( GATE ) {
    const field = text => ({ clazz: "android.widget.EditText", text });
    await device.wait({ text: "This address is locked" });
    await shot("1b-gate");
    await device.fill(field("Username"), GATE.user);
    await device.fill(field("Password"), "wrong");
    await device.tap({ text: "Connect" });
    await device.wait({ textMatches: ".*refused that username or password.*" });
    check("gate: a wrong password is refused and asked for again", true);
    await device.fill(field("Password"), GATE.password);
    await device.tap({ text: "Connect" });
  }

  /* ---------- join, then the live sheet ---------- */
  const gamePage = await until("the game view to open the join page", async () => { const g = (await pages()).game; return g && /\/join$/.test(new URL(g.url()).pathname) ? g : null; });
  await until("the join page to be handed over", async () => front() === "game");
  check("join: the game's own join page is in front", true);
  check("join: the loader ran before the page (map off, user selectable)", await gamePage.evaluate(() =>
    (localStorage.getItem("core.noCanvas") === "true") && !document.querySelectorAll("option")[1].disabled && document.body.classList.contains("sheet-companion-join")));
  await shot("2-join");
  await gamePage.selectOption('select[name="userid"]', "u1");
  await gamePage.locator('button[name="join"]').click();
  await until("the sheet to go live", () => gamePage.evaluate(() => globalThis.__sheetCompanion?.bridge?.status === "live"), 120000);
  check("game: the sheet is live inside the game page", (await gamePage.locator("#sheet-companion-root h1").innerText()) === "Akra Stonehammer");
  check("game: the sheet is in front", front() === "game");
  await shot("3-sheet");
  const css = await gamePage.evaluate(() => getComputedStyle(document.querySelector("#sheet-companion-root").shadowRoot.querySelector(".app")).display);
  check("game: the sheet's stylesheet was served by the app", css !== "inline" && css !== "", css);

  /* ---------- a roll through the game's own window, and back ---------- */
  await gamePage.locator("#sheet-companion-root .tab", { hasText: "Skills" }).click();
  await sleep(600);
  await gamePage.locator('#sheet-companion-root .page[data-page="skills"] .chip').first().click();
  const normal = gamePage.locator('dialog.sheet-companion-lifted button[data-action="normal"]');
  await normal.waitFor();
  adb("shell", "input", "keyevent", "4");
  await until("back to close the game's window", async () => (await gamePage.locator("dialog.sheet-companion-lifted").count()) === 0, 15000);
  check("back: closes the game's roll window, and the app stays in front", adb("shell", "dumpsys", "activity", "activities").includes(`ResumedActivity: ActivityRecord`)
    && /ResumedActivity[^\n]*sheetcompanion/.test(adb("shell", "dumpsys", "activity", "activities")));
  await gamePage.locator("#sheet-companion-root .hp").click();
  await gamePage.locator('#sheet-companion-root .key[data-key="5"]').click();
  await gamePage.locator("#sheet-companion-root .btn.harm").click();
  await sleep(2500);
  check("game: hit points change through the pad", (await gamePage.locator("#sheet-companion-root .hp-value").innerText()).replace(/\s+/g, "") === "31/38");
  const saved = await until("the sheet to be saved by the app", () => gamePage.evaluate(() => globalThis.SheetCompanionHost.getSnapshot().length > 100), 15000).catch(() => false);
  check("app: keeps the last-known sheet", !!saved);
  check("app: a game page can't point the app at another address", await gamePage.evaluate(() => {
    const before = globalThis.SheetCompanionHost.getServerUrl();
    globalThis.SheetCompanionHost.setServerUrl("https://example.com");
    return globalThis.SheetCompanionHost.getServerUrl() === before;
  }));
  const log = await gamePage.evaluate(() => globalThis.SheetCompanionHost.getLog());
  check("app: the debug log has the app's and the page's lines", /Opening http/.test(log) && /Sheet Companion started/.test(log), log.split("\n").slice(-3).join(" | ").slice(0, 300));

  /* ---------- restart: saved sheet first, still logged in ---------- */
  adb("shell", "input", "keyevent", "4");
  await sleep(1500);
  check("back: with nothing open the app steps aside without closing", !/ResumedActivity[^\n]*sheetcompanion/.test(adb("shell", "dumpsys", "activity", "activities"))
    && adb("shell", "pidof", PKG).trim().length > 0);
  adb("shell", "am", "force-stop", PKG);
  context = null;
  await sleep(1000);
  launch();
  const again = await until("the game view after a restart", async () => (await pages()).game, 90000);
  await until("the sheet to go live again", () => again.evaluate(() => globalThis.__sheetCompanion?.bridge?.status === "live"), 120000);
  check(`restart: straight back to the live sheet, no second login${GATE ? ", and the address's own login is remembered" : ""}`, /\/game$/.test(new URL(again.url()).pathname));
  await shot("4-restart");

  /* ---------- disconnect and reconnect ---------- */
  // The app closes the game page in answer, so the call may never return.
  await again.evaluate(() => globalThis.SheetCompanionHost.disconnect()).catch(() => {});
  const local2 = await until("the disconnected page", async () => { const l = (await pages()).local; return l && l.url().includes("state=disconnected") ? l : null; });
  await local2.waitForSelector("#setup.show.notice");
  check("disconnect: the app leaves the game and says so", (front() === "local") && (await local2.locator("#setup-title").innerText()) === "Disconnected");
  await shot("5-disconnected");
  await local2.locator("#retry").click();
  const back = await until("the game view after reconnect", async () => { const g = (await pages()).game; return g && /\/game$/.test(new URL(g.url()).pathname) ? g : null; }, 90000);
  await until("the sheet to go live after reconnect", () => back.evaluate(() => globalThis.__sheetCompanion?.bridge?.status === "live"), 120000);
  check("reconnect: the sheet is live again", front() === "game");

  /* ---------- the game goes away ---------- */
  await game.close();
  await back.evaluate(() => globalThis.SheetCompanionHost.reload()).catch(() => {});
  const local3 = await until("the error page", async () => { const l = (await pages()).local; return l && l.url().includes("state=error") ? l : null; }, 90000);
  await local3.waitForSelector("#setup.show");
  const reason = await local3.locator("#setup-error").innerText();
  check("unreachable: the app explains and offers to try again", (front() === "local") && reason.length > 10 && await local3.locator("#retry").isVisible(), reason);
  await shot("6-unreachable");
} catch (err) {
  check("run completed", false, String(err.stack ?? err).split("\n").slice(0, 3).join(" "));
  try { writeFileSync(join(SHOTS, "fail.png"), await device.screenshot()); } catch { /* no device */ }
} finally {
  try { if ( reversed ) adb("-s", device.serial(), "reverse", "--remove", `tcp:${game.port}`); } catch { /* cable pulled */ }
  try { if ( device && !process.env.KEEP ) adb("-s", device.serial(), "uninstall", PKG); } catch { /* already gone */ }
  await device?.close().catch(() => {});
  await game.close().catch(() => {});
}
console.log(`${results.filter(Boolean).length}/${results.length} Android smoke checks passed (screenshots in ${SHOTS})`);
process.exit(results.every(Boolean) ? 0 : 1);
