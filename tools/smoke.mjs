/**
 * Dev smoke test without Foundry: a pretend game origin with a /join and a /game page, the loader injected at
 * document start and web/ served at /__sheet_companion__/, exactly as the app and the live test do it.
 * It proves the wiring (loader -> main -> join/boot -> sheet), not dnd5e behaviour.   node tools/smoke.mjs
 */
import { createRequire } from "node:module";
import { startFakeGame } from "./fake-game.mjs";
import { readFileSync, existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));
const WEB = join(REPO, "web");
const TYPES = { ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css" };

const game = await startFakeGame();

const base = game.base;
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`); };

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript({ path: join(WEB, "loader.js") });
  await ctx.route("**/__sheet_companion__/**", route => {
    const file = normalize(join(WEB, new URL(route.request().url()).pathname.split("/__sheet_companion__/")[1] ?? ""));
    if ( !file.startsWith(WEB) || !existsSync(file) ) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "text/plain", body: readFileSync(file) });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e.stack ?? e)));
  page.on("console", m => { if ( m.type() === "error" ) errors.push(m.text()); });

  await page.goto(`${base}/join`);
  await page.waitForFunction(() => window.__sheetCompanionState === "join");
  check("join: greyed-out user enabled, placeholder left alone", await page.evaluate(() => {
    const o = [...document.querySelectorAll("option")]; return !o[1].disabled && (localStorage.getItem("core.noCanvas") === "true");
  }));
  check("join: viewport meta added", await page.evaluate(() => !!document.querySelector('meta[name="viewport"]')));

  await page.goto(`${base}/game`);
  await page.waitForFunction(() => window.__sheetCompanionState === "live", null, { timeout: 10000 });
  check("game: sheet goes live with the character", (await page.locator("#sheet-companion-root h1").innerText()) === "Akra Stonehammer");
  const head = await page.locator("#sheet-companion-root .head").innerText().catch(() => page.locator("#sheet-companion-root header").innerText());
  check("game: nothing stray in the header", !/\bnull\b|undefined|NaN/.test(head), head.replace(/\s+/g, " "));
  check("game: same-user guard installed", await page.evaluate(() => window.__sheetCompanion.guarded === true));
  await page.locator("#sheet-companion-root .tab", { hasText: "Skills" }).tap();
  await page.waitForTimeout(500);
  await page.locator('#sheet-companion-root .page[data-page="skills"] .chip').first().tap();
  const normal = page.locator('dialog.sheet-companion-lifted button[data-action="normal"]');
  await normal.waitFor();
  check("game: the game's own roll window comes up over the sheet", await normal.evaluate(el => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + (r.width / 2), r.top + (r.height / 2)) === el;
  }));
  // The phone's keyboard opening changes the window's size, and Foundry complains about small screens each time.
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(400);
  check("game: Foundry's too-small-screen complaint is kept off the sheet", (await page.locator("#sheet-companion-root .toast.show").count()) === 0,
    await page.locator("#sheet-companion-root .toast").innerText());
  await page.evaluate(() => window.ui.notifications.notify("No spell slots left.", "warning"));
  await page.waitForTimeout(300);
  check("game: the game's other messages still reach the sheet", (await page.locator("#sheet-companion-root .toast.show").innerText().catch(() => "")).includes("No spell slots left."));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await normal.tap();
  await page.waitForTimeout(300);
  check("game: a tap rolls through the actor and the strip shows the total", (await page.evaluate(() => window.rolled)) === 1
    && (await page.locator("#sheet-companion-root .result").innerText()).includes("14"));
  await page.locator("#sheet-companion-root .hp").tap();
  await page.locator('#sheet-companion-root .key[data-key="5"]').tap();
  await page.locator("#sheet-companion-root .btn.harm").tap();
  await page.waitForTimeout(400);
  check("game: damage comes off temp HP first and the header follows", (await page.locator("#sheet-companion-root .hp-value").innerText()).replace(/\s+/g, "") === "31/38");
  await page.waitForTimeout(1700);
  check("game: last-known sheet saved", await page.evaluate(() => JSON.parse(localStorage.getItem("sheet-companion.snapshot")).name === "Akra Stonehammer"));
  check("game: back closes nothing when nothing is open", await page.evaluate(() => window.__sheetCompanion.back() === false));
  // From the first frame the stylesheet is in, the hidden message bar and panel must already be out of sight.
  await page.addInitScript(() => {
    window.__seen = [];
    const tick = () => {
      const root = document.querySelector("#sheet-companion-root")?.shadowRoot;
      const toast = root?.querySelector(".toast");
      if ( toast && (getComputedStyle(toast).position === "absolute") ) window.__seen.push(`${getComputedStyle(toast).opacity} ${getComputedStyle(root.querySelector(".panel")).transform}`);
      if ( window.__seen.length < 30 ) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.reload();
  await page.waitForSelector("#sheet-companion-root .app");
  check("game: reload shows the last-known sheet before the game is ready",
    ["snapshot", "live"].includes(await page.locator("#sheet-companion-root .app").getAttribute("data-status")));
  await page.waitForFunction(() => window.__seen.length >= 30, null, { timeout: 10000 });
  const seen = [...new Set(await page.evaluate(() => window.__seen))];
  check("game: nothing is seen sliding away as the sheet first appears", (seen.length === 1) && seen[0].startsWith("0 "), seen.join(" | ").slice(0, 300));
  await page.waitForSelector("#sheet-companion-root .app.ready");
  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 600));
} finally {
  await browser.close();
  await game.close();
}
console.log(`${results.filter(Boolean).length}/${results.length} smoke checks passed`);
process.exitCode = results.every(Boolean) ? 0 : 1;
