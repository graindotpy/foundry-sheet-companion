/**
 * Dev tool: screenshot every page and panel of the sheet from the preview server at a phone size.
 *   node tools/shots.mjs [outDir=.shots]      (needs Playwright; starts its own preview server)
 */
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const out = resolve(process.argv[2] ?? ".shots");
mkdirSync(out, { recursive: true });
const port = 8124;
const server = spawn(process.execPath, ["tools/preview.mjs"], { env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
await new Promise(r => setTimeout(r, 600));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.SCALE ?? 1), isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e.stack ?? e)));
  page.on("console", m => { if ( m.type() === "error" ) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/local.html?preview=1`);
  await page.waitForSelector("#sheet-companion-local .app");
  await page.waitForTimeout(300);
  const tabs = await page.locator(".tab").allTextContents();
  for ( const [i, tab] of tabs.entries() ) {
    await page.locator(".tab", { hasText: tab }).first().tap();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${i + 1}-${tab.toLowerCase()}.png` });
  }
  await page.locator(".tab", { hasText: "Actions" }).first().tap();
  await page.waitForTimeout(500);
  await page.locator('.page[data-page="actions"] .row.item', { hasText: "Mace" }).tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/panel-item.png` });
  // The sheet's own roll box, then the result card held up while the item's box stays open.
  await page.locator(".panel .btn.primary").first().tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/roll-box-attack.png` });
  await page.locator(".panel input[data-prompt-field]").fill("1d4");
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/roll-box-attack-bonus.png` });
  await page.locator('.panel [data-prompt-press="normal"]').tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/result-attack.png` });
  await page.locator(".panel .btn", { hasText: /^Roll / }).first().tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/roll-box-damage.png` });
  await page.locator('.panel [data-prompt-press="normal"]').tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/result-attack-and-damage.png` });
  await page.locator(".panel-close").tap();
  await page.waitForTimeout(300);
  await page.locator(".tab", { hasText: "Skills" }).first().tap();
  await page.waitForTimeout(500);
  await page.locator('.page[data-page="skills"] .chip').first().tap();
  await page.waitForTimeout(300);
  await page.locator('.panel [data-prompt-press="advantage"]').tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/result-skill.png` });
  await page.locator(".outcome").tap();
  await page.locator(".hp").tap();
  await page.locator('.key[data-key="1"]').tap();
  await page.locator('.key[data-key="2"]').tap();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/panel-hp.png` });
  await page.locator(".btn.harm").tap();
  await page.waitForTimeout(300);
  await page.locator(".result").tap();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/panel-rolls.png` });
  // The Encounter page: as a player, then as a GM login with no character.
  for ( const who of ["player", "gm"] ) {
    await page.goto(`http://127.0.0.1:${port}/local.html?preview=1&encounter=${who}`);
    await page.waitForSelector("#sheet-companion-local .app.ready");
    await page.locator(".tab", { hasText: "Encounter" }).first().tap();
    await page.waitForTimeout(1600);
    await page.screenshot({ path: `${out}/encounter-${who}.png` });
  }
  await page.goto(`http://127.0.0.1:${port}/local.html?preview=1`);
  await page.waitForSelector("#sheet-companion-local .app.ready");
  await page.locator(".tab", { hasText: "Encounter" }).first().tap();
  await page.waitForTimeout(1600);
  await page.screenshot({ path: `${out}/encounter-none.png` });
  await page.goto(`http://127.0.0.1:${port}/local.html`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/setup.png` });
  console.log(errors.length ? `PAGE ERRORS:\n${errors.join("\n")}` : "no page errors");
  console.log(`saved to ${out}`);
} finally {
  await browser.close();
  server.kill();
}
