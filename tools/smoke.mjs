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
  // dnd5e's roll window is kept out of sight and the sheet shows the same choices as its own roll box.
  const root = "#sheet-companion-root";
  const box = page.locator(`${root} .prompt`);
  const bonus = page.locator(`${root} input[data-prompt-field="roll.0.situational"]`);
  const skill = page.locator(`${root} .page[data-page="skills"] .chip`).first();
  await box.waitFor();
  const shown = await page.evaluate(() => {
    const el = document.querySelector("#sheet-companion-root").shadowRoot;
    const win = document.querySelector("dialog.roll-configuration");
    const r = win.getBoundingClientRect();
    return { title: el.querySelector(".prompt h2").textContent, formula: el.querySelector(".formula-text").textContent,
      answers: [...el.querySelectorAll(".answer")].map(b => b.textContent.trim()), who: [...el.querySelectorAll("select option")].map(o => o.textContent),
      hidden: win.classList.contains("sheet-companion-mirrored") && (r.right < 0) && (getComputedStyle(win).visibility === "hidden"),
      dimmed: document.documentElement.classList.contains("sheet-companion-dialog") };
  });
  check("roll box: the sheet's own box shows the game's choices for the roll", (shown.title === "Skill check") && (shown.formula === "1d20 + 2")
    && (shown.answers.join() === "Advantage,Normal,Disadvantage") && (shown.who.join() === "Everyone,GM and me,GM only,Only me"), JSON.stringify(shown));
  check("roll box: the game's own roll window stays out of sight", shown.hidden && !shown.dimmed, JSON.stringify(shown));
  // The phone's keyboard opening changes the window's size, and Foundry complains about small screens each time.
  await bonus.tap();
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(400);
  check("game: Foundry's too-small-screen complaint is kept off the sheet", (await page.locator(`${root} .toast.show`).count()) === 0,
    await page.locator(`${root} .toast`).innerText());
  await page.evaluate(() => window.ui.notifications.notify("No spell slots left.", "warning"));
  await page.waitForTimeout(300);
  check("game: the game's other messages still reach the sheet", (await page.locator(`${root} .toast.show`).innerText().catch(() => "")).includes("No spell slots left."));
  await bonus.pressSequentially("3", { delay: 30 });
  await page.waitForFunction(() => document.querySelector("#sheet-companion-root").shadowRoot.querySelector(".formula-text")?.textContent === "1d20 + 2 + 3", null, { timeout: 5000 }).catch(() => {});
  const typed = await page.evaluate(() => {
    const el = document.querySelector("#sheet-companion-root").shadowRoot;
    return { formula: el.querySelector(".formula-text").textContent, focus: el.activeElement?.dataset?.promptField ?? "", value: el.querySelector("input[data-prompt-field]").value, redraws: window.redraws };
  });
  check("roll box: the formula follows the bonus as it is typed, and typing is not interrupted",
    (typed.formula === "1d20 + 2 + 3") && (typed.focus === "roll.0.situational") && (typed.value === "3"), JSON.stringify(typed));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.locator(`${root} .answer[data-prompt-press="advantage"]`).tap();
  await page.waitForFunction(() => window.rolled === 1, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  const answered = await page.evaluate(() => ({ rolled: window.rolled, last: window.lastRoll, left: document.querySelectorAll("dialog.roll-configuration").length }));
  check("roll box: the answer and the bonus reach the game's own window, which rolls", (answered.rolled === 1) && (answered.left === 0)
    && (answered.last?.action === "advantage") && (answered.last?.bonus === "3") && (answered.last?.rollMode === "publicroll"), JSON.stringify(answered));
  check("roll box: it closes once the roll is made", ((await box.count()) === 0) && !(await page.locator(`${root} .app`).getAttribute("class")).includes("panel-open"));
  const card = page.locator(`${root} .outcome.show`);
  check("result card: the total is shown large at the top of the screen", (await card.count()) === 1 && (await card.innerText()).includes("17")
    && (await card.innerText()).includes("Skill check") && ((await card.boundingBox())?.y < 200), (await card.innerText().catch(() => "")).replace(/\s+/g, " "));
  check("game: the strip shows the total too", (await page.locator(`${root} .result`).innerText()).includes("17"));
  await page.waitForTimeout(4500);
  check("result card: it stays until it is put away", (await card.count()) === 1);
  // A new roll's box clears the last result away, so it is not taken for the new roll's.
  await skill.tap();
  await box.waitFor();
  await page.waitForTimeout(250);
  check("result card: a new roll's box clears the last result away", (await card.count()) === 0);
  await page.locator(`${root} .answer[data-prompt-press="normal"]`).tap();
  await page.waitForFunction(() => window.rolled === 2, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  await card.tap();
  await page.waitForTimeout(200);
  check("result card: a tap puts it away", (await card.count()) === 0);
  // Cancel: the roll is called off in the game as well, and nothing is rolled.
  await skill.tap();
  await box.waitFor();
  await page.waitForTimeout(250);
  // The same user rolling at the desktop meanwhile: it joins the strip, and is not held up as this phone's result.
  await page.evaluate(() => window.elsewhere());
  await page.waitForTimeout(300);
  check("result card: a roll made at the desktop while the phone's roll box is open raises no card", (await page.locator(`${root} .result`).innerText()).includes("9")
    && ((await card.count()) === 0));
  await page.locator(`${root} .panel-close`).tap();
  await page.waitForTimeout(400);
  check("roll box: Cancel calls the roll off in the game", (await page.evaluate(() => (window.rolled === 2) && (document.querySelectorAll("dialog.roll-configuration").length === 0)))
    && ((await box.count()) === 0) && ((await card.count()) === 0));
  // A damage roll with two formulas: bonuses typed into both, one straight after the other, must both reach the game.
  await page.locator(`${root} .tab`, { hasText: "Actions" }).tap();
  await page.waitForTimeout(600);
  await page.locator(`${root} .page[data-page="actions"] .row.item`, { hasText: "Mace" }).tap();
  await page.waitForTimeout(400);
  await page.locator(`${root} .panel [data-act="rollDamage"]`).first().tap();
  await box.waitFor();
  await page.locator(`${root} input[data-prompt-field="roll.0.situational"]`).pressSequentially("1", { delay: 20 });
  await page.locator(`${root} input[data-prompt-field="roll.1.situational"]`).pressSequentially("2", { delay: 20 });
  await page.waitForFunction(() => [...document.querySelector("#sheet-companion-root").shadowRoot.querySelectorAll(".formula-text")].map(e => e.textContent).join("|") === "1d6 + 2 + 1|1d4 + 2", null, { timeout: 5000 }).catch(() => {});
  const two = await page.evaluate(() => {
    const el = document.querySelector("#sheet-companion-root").shadowRoot;
    return { formulas: [...el.querySelectorAll(".formula-text")].map(e => e.textContent), answers: [...el.querySelectorAll(".answer")].map(b => b.textContent.trim()),
      values: [...el.querySelectorAll("input[data-prompt-field]")].map(i => i.value) };
  });
  check("roll box: two formulas each follow their own bonus, typed one straight after the other",
    (two.formulas.join("|") === "1d6 + 2 + 1|1d4 + 2") && (two.values.join() === "1,2") && (two.answers.join() === "Critical Hit,Normal"), JSON.stringify(two));
  await page.locator(`${root} .answer[data-prompt-press="critical"]`).tap();
  await page.waitForFunction(() => window.rolled === 3, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  const damage = await page.evaluate(() => window.lastRoll);
  check("roll box: both bonuses and the answer reach the game's window", (damage?.action === "critical") && (damage?.bonuses?.join() === "1,2"), JSON.stringify(damage));
  check("result card: a roll from an item's box is held above that box", (await card.innerText().catch(() => "")).includes("9")
    && ((await page.locator(`${root} .panel [data-act="rollDamage"]`).count()) > 0)
    && ((await card.boundingBox())?.y + (await card.boundingBox())?.height <= (await page.locator(`${root} .panel`).boundingBox())?.y), (await card.innerText().catch(() => "")).replace(/\s+/g, " "));
  await page.waitForTimeout(4200);
  await page.locator(`${root} .panel-close`).tap();
  await page.waitForTimeout(300);
  check("result card: closing the item's box puts it away", (await card.count()) === 0);
  // Any other window of the game's (a rest) still comes up as it is, over the sheet.
  await page.locator(`${root} .tab`, { hasText: "More" }).tap();
  await page.waitForTimeout(600);
  await page.locator(`${root} [data-act="shortRest"]`).tap();
  const rest = page.locator('dialog.sheet-companion-lifted button[data-action="rest"]');
  await rest.waitFor();
  check("game: a window that is not a roll comes up over the sheet as it is", await rest.evaluate(el => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + (r.width / 2), r.top + (r.height / 2)) === el;
  }));
  await rest.tap();
  await page.waitForTimeout(300);
  check("game: and it answers the game", (await page.evaluate(() => window.rested)) === 1);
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
  await page.waitForFunction(() => window.__sheetCompanionState === "live", null, { timeout: 10000 });
  await page.evaluate(() => window.elsewhere());
  await page.waitForTimeout(400);
  check("result card: a roll made at the desktop joins the strip but raises no card", (await page.locator("#sheet-companion-root .result").innerText()).includes("9")
    && ((await page.locator("#sheet-companion-root .outcome.show").count()) === 0));
  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 600));
} finally {
  await browser.close();
  await game.close();
}
console.log(`${results.filter(Boolean).length}/${results.length} smoke checks passed`);
process.exitCode = results.every(Boolean) ? 0 : 1;
