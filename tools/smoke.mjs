/**
 * Dev smoke test without Foundry: a pretend game origin with a /join and a /game page, the loader injected at
 * document start and web/ served at /__sheet_companion__/, exactly as the app and the live test do it.
 * It proves the wiring (loader -> main -> join/boot -> sheet), not dnd5e behaviour.   node tools/smoke.mjs
 */
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));
const WEB = join(REPO, "web");
const TYPES = { ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css" };

const JOIN = `<!doctype html><html><head><title>join</title></head><body><form id="join-game">
<select name="userid"><option value=""></option><option value="u1" disabled>Akra</option><option value="u2">Other</option></select>
<input name="password" type="password"><button name="join">Join</button></form></body></html>`;
// Foundry's game page fixes <body> in place, which makes it a layer of its own: the sheet and dnd5e's windows must share it.
const GAME = `<!doctype html><html><head><title>game</title><style>body { position: fixed; inset: 0; margin: 0; }</style></head><body><div id="interface">Foundry UI</div>
<script type="module">
import { fakeActor, CONFIG_DND5E } from "/fixtures/fake-actor.mjs";
const actor = fakeActor();
actor.type = "character"; actor.isOwner = true;
const items = actor.items; actor.items = Object.assign(items, { get: id => items.find(i => i.id === id) });
const ask = () => new Promise(done => {
  const win = document.createElement("dialog");
  win.className = "application dnd5e2 roll-configuration";
  win.style.cssText = "z-index: 101; width: 390px; left: 0; top: 240px; position: absolute;";
  win.innerHTML = '<button type="submit" data-action="normal">Normal</button>';
  win.querySelector("button").addEventListener("click", () => { win.remove(); done(); });
  document.body.appendChild(win);
  win.show();
});
actor.rollSkill = async (config, dialog) => { if ( dialog?.configure !== false ) await ask(); window.rolled = (window.rolled ?? 0) + 1; hooks.createChatMessage?.forEach(fn => fn({ id: "m" + window.rolled, author: { id: "u1" }, flavor: "Skill check",
  flags: { dnd5e: { roll: { type: "skill" } } }, rolls: [{ total: 14, formula: "1d20 + 2", dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] })); };
actor.update = async changes => { Object.entries(changes).forEach(([k, v]) => { if ( k === "system.attributes.hp.value" ) actor.system.attributes.hp.value = v; if ( k === "system.attributes.hp.temp" ) actor.system.attributes.hp.temp = v ?? 0; }); hooks.updateActor?.forEach(fn => fn(actor)); };
actor.challengeConcentration = async () => {};
const hooks = {};
window.Hooks = { on: (n, fn) => (hooks[n] ??= []).push(fn) };
window.CONFIG = { DND5E: CONFIG_DND5E };
window.CONST = { DICE_ROLL_MODES: { PUBLIC: "publicroll", PRIVATE: "gmroll", BLIND: "blindroll", SELF: "selfroll" } };
window.ui = { notifications: { notify() {} } };
const listeners = { modifyDocument: [() => {}] };
window.game = {
  version: "13.351", system: { id: "dnd5e", version: "5.3.3" }, user: { id: "u1", character: actor },
  users: { contents: [{ id: "u1" }, { id: "gm", isGM: true, active: true }] },
  actors: { filter: fn => [actor].filter(fn) }, modules: { filter: () => [] },
  settings: { get: (ns, key) => key === "rollMode" ? "publicroll" : false, set: async () => {} },
  socket: { listeners: n => [...(listeners[n] ?? [])], off: n => { listeners[n] = []; }, on: (n, fn) => (listeners[n] ??= []).push(fn), io: { on() {} } },
  i18n: { localize: s => s, format: s => s }
};
setTimeout(() => { window.game.ready = true; }, 400);
</script></body></html>`;

const server = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if ( path === "/join" ) { res.writeHead(200, { "content-type": "text/html" }); return res.end(JOIN); }
  if ( path === "/game" ) { res.writeHead(200, { "content-type": "text/html" }); return res.end(GAME); }
  if ( path.startsWith("/fixtures/") ) { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(readFileSync(join(REPO, "tests", path))); }
  res.writeHead(404); res.end();
}).listen(0, "127.0.0.1");
await new Promise(r => server.once("listening", r));
const base = `http://127.0.0.1:${server.address().port}`;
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
  await page.reload();
  await page.waitForSelector("#sheet-companion-root .app");
  check("game: reload shows the last-known sheet before the game is ready",
    ["snapshot", "live"].includes(await page.locator("#sheet-companion-root .app").getAttribute("data-status")));
  check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 600));
} finally {
  await browser.close();
  server.close();
}
console.log(`${results.filter(Boolean).length}/${results.length} smoke checks passed`);
process.exitCode = results.every(Boolean) ? 0 : 1;
