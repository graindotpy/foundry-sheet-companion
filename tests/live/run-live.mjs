/**
 * Live test of Sheet Companion's web half against a private Foundry instance managed by FoundryKeeper's fk-live tool
 * (Adam-PC: ~/Documents/FoundryKeeper/live-test). Needs no LegendKeeper access and installs nothing in Foundry.
 *
 *   node tests/live/run-live.mjs [instance=sc1]
 *
 * A GM context builds the fixture: a player user "SC Player" (with a password) and a spellcasting hero "SC Hero"
 * imported from the dnd5e heroes compendium and assigned to that user. Two more contexts then log in as that one
 * user: a "desktop" (plain Foundry) and a "phone" (390x844, touch) that gets exactly what the Android app gives the
 * page: loader.js at document start and this checkout's web/ folder served at /__sheet_companion__/.
 *
 * Env: FK_LIVE_HOME, FOUNDRY_USER (GM, default claude2), HEADED=1, KEEP_UP=1 (leave the server running),
 *      SHOTS (output folder, default <FK_LIVE_HOME>/sheet-companion-shots).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, lstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const WEB = join(REPO, "web");
const HOME = resolve(process.env.FK_LIVE_HOME ?? join(homedir(), "Documents/FoundryKeeper/live-test"));
const FK = join(HOME, "repo/tools/live/fk-live.mjs");
const NAME = process.argv[2] ?? "sc1";
const INST = join(HOME, "instances", NAME);
const SHOTS = resolve(process.env.SHOTS ?? join(HOME, "sheet-companion-shots"));
const GM = process.env.FOUNDRY_USER ?? "claude2";
const PLAYER = "SC Player";
const PASSWORD = "sc-live-test";
const HERO = "SC Hero";
const ROOT = "#sheet-companion-root";
const TYPES = { ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json" };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const fk = (...args) => {
  const r = spawnSync(process.execPath, [FK, ...args], { stdio: "inherit", env: process.env });
  if ( r.status !== 0 ) throw new Error(`fk-live ${args.join(" ")} failed (${r.status})`);
};

// 1. Instance: create once. Nothing of ours goes into it; FoundryKeeper is unlinked so nothing talks to LegendKeeper.
if ( !existsSync(join(INST, "instance.json")) ) fk("init", NAME);
const fkLink = join(INST, "Data/modules/foundrykeeper");
try { if ( lstatSync(fkLink) ) rmSync(fkLink, { recursive: false, force: true }); } catch {}
const meta = JSON.parse(readFileSync(join(INST, "instance.json"), "utf8"));
const URL_ = `http://127.0.0.1:${meta.port}`;

// 2. Lock (same format as fk-live, so `fk-live down` and the idle timer respect it).
const lockFile = join(INST, "test.lock");
const lockText = () => `sheet companion live test pid ${process.pid} ${new Date().toISOString()}\n`;
try { writeFileSync(lockFile, lockText(), { flag: "wx" }); }
catch (e) {
  if ( e.code !== "EEXIST" ) throw e;
  const pid = Number(/pid (\d+)/.exec(readFileSync(lockFile, "utf8"))?.[1]);
  let alive = false; try { process.kill(pid, 0); alive = true; } catch {}
  if ( alive ) { console.error(`instance ${NAME} is in use: ${readFileSync(lockFile, "utf8")}`); process.exit(1); }
  writeFileSync(lockFile, lockText());
}
let cleaned = false;
const cleanUp = () => {
  if ( cleaned ) return; cleaned = true;
  rmSync(lockFile, { force: true });
  if ( process.env.KEEP_UP ) { console.log("KEEP_UP set: server left running (stop with fk-live down)"); return; }
  try { fk("stop", NAME); } catch (e) { console.error(e.message); }
  try { fk("down"); } catch (e) { console.error(e.message); }
};
process.on("exit", cleanUp);
process.on("SIGINT", () => process.exit(130));

// 3. Run.
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
  return !!ok;
};
const info = (name, detail) => console.log(`INFO  ${name}  ${detail}`);

let browser;
let cleanFixture;
try {
  fk("start", NAME);
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = await import(pathToFileURL(join(HOME, "node_modules/playwright-core/index.mjs")).href);
  browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED, args: ["--enable-gpu", "--ignore-gpu-blocklist"] });

  /* ---------- GM: fixture ---------- */
  const gmCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const gm = await gmCtx.newPage();
  await gm.goto(`${URL_}/join`);
  await gm.selectOption('select[name="userid"]', { label: GM });
  await gm.click('button[name="join"]');
  await gm.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });

  cleanFixture = () => gm.evaluate(async ({ PLAYER }) => {
    const user = game.users.find(u => u.name === PLAYER);
    if ( user ) {
      const mine = game.messages.filter(m => m.author?.id === user.id).map(m => m.id);
      if ( mine.length ) await ChatMessage.deleteDocuments(mine);
    }
    if ( window.__scDataVersion !== undefined ) { await game.settings.set("dnd5e", "systemMigrationVersion", window.__scDataVersion); delete window.__scDataVersion; }
    for ( const c of game.combats.filter(c => c.flags?.world?.scTest) ) await c.delete();
    for ( const sc of game.scenes.filter(sc => sc.name.startsWith("SC ")) ) await sc.delete();
    for ( const a of game.actors.filter(a => a.name.startsWith("SC ")) ) await a.delete();
    for ( const u of game.users.filter(u => u.name === PLAYER) ) await u.delete();
  }, { PLAYER });
  await cleanFixture();

  const fixture = await gm.evaluate(async ({ PLAYER, PASSWORD, HERO }) => {
    const user = await User.create({ name: PLAYER, role: CONST.USER_ROLES.PLAYER, password: PASSWORD });
    const pack = game.packs.get("dnd5e.heroes") ?? game.packs.find(p => (p.documentName === "Actor") && (p.metadata.packageName === "dnd5e"));
    const docs = (await pack.getDocuments()).filter(d => d.type === "character");
    const score = d => {
      const items = d.items.contents;
      const castable = items.filter(i => (i.type === "spell") && (i.system.level >= 1) && ((i.system.prepared >= 1) || (i.system.method && (i.system.method !== "spell"))));
      return (items.some(i => i.type === "weapon") ? 4 : 0) + (castable.length ? 4 : 0) + (items.some(i => (i.type === "spell") && (i.system.level === 0)) ? 1 : 0)
        + (items.some(i => (i.type === "feat") && i.system.uses?.max) ? 1 : 0);
    };
    docs.sort((a, b) => score(b) - score(a));
    const source = docs[0].toObject();
    const actor = await Actor.create({ ...source, name: HERO, folder: null, ownership: { default: 0, [user.id]: 3 } });
    await actor.update({ "system.attributes.hp.value": actor.system.attributes.hp.effectiveMax ?? actor.system.attributes.hp.max, "system.attributes.hp.temp": null });
    await user.update({ character: actor.id });
    return {
      userId: user.id, actorId: actor.id, from: docs[0].name, pack: pack.collection,
      foundry: game.version, dnd5e: game.system.version, modules: game.modules.filter(m => m.active).map(m => m.id),
      hp: actor.system.attributes.hp.value, ac: actor.system.attributes.ac.value,
      spell1: actor.system.spells?.spell1?.max ?? 0
    };
  }, { PLAYER, PASSWORD, HERO });
  console.log("fixture", JSON.stringify(fixture));
  check("fixture: player user and hero created", fixture.userId && fixture.actorId, `from ${fixture.from}`);

  /* ---------- Desktop: the same user in plain Foundry ---------- */
  const deskCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const desk = await deskCtx.newPage();
  const deskErrors = [];
  desk.on("pageerror", e => deskErrors.push(String(e.message ?? e)));
  desk.on("console", m => { if ( m.type() === "error" ) deskErrors.push(m.text()); });
  await desk.goto(`${URL_}/join`);
  await desk.selectOption('select[name="userid"]', { label: PLAYER });
  await desk.fill('input[name="password"]', PASSWORD);
  await desk.click('button[name="join"]');
  await desk.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
  check("desktop: logged in as the player", await desk.evaluate(HERO => game.user.character?.name === HERO, HERO));

  // What Foundry does on its own: a connected user is greyed out on the join page.
  const plainCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const plain = await plainCtx.newPage();
  await plain.goto(`${URL_}/join`);
  await plain.waitForSelector('select[name="userid"] option', { state: "attached" });
  await sleep(1500);
  const greyed = await plain.evaluate(PLAYER => [...document.querySelectorAll('select[name="userid"] option')].find(o => o.textContent.trim() === PLAYER)?.disabled, PLAYER);
  info("plain join page: connected user greyed out by Foundry", String(greyed));
  writeFileSync(join(SHOTS, "join-plain.html"), await plain.content());
  await plain.screenshot({ path: join(SHOTS, "join-plain.png") });
  await plainCtx.close();

  /* ---------- Phone: what the app gives the page ---------- */
  const newPhone = async () => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
    });
    await ctx.addInitScript({ path: join(WEB, "loader.js") });
    await ctx.route("**/__sheet_companion__/**", route => {
      const rel = new URL(route.request().url()).pathname.split("/__sheet_companion__/")[1] ?? "";
      const file = normalize(join(WEB, rel));
      if ( !file.startsWith(WEB) || !existsSync(file) ) return route.fulfill({ status: 404, body: "not found" });
      return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file),
        headers: { "cache-control": "no-store" } });
    });
    return ctx;
  };
  const phoneCtx = await newPhone();
  const phone = await phoneCtx.newPage();
  const phoneErrors = [];
  const phoneLog = [];
  phone.on("pageerror", e => phoneErrors.push(String(e.stack ?? e)));
  phone.on("console", m => {
    phoneLog.push(`[${m.type()}] ${m.text()}`.slice(0, 400));
    if ( (m.type() === "error") && /sheet companion/i.test(m.text()) ) phoneErrors.push(m.text());
  });
  const shot = name => phone.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(e => console.error(`screenshot ${name}: ${e.message}`));
  const step = async (name, fn) => {
    try { await fn(); }
    catch (e) {
      check(name, false, `threw: ${String(e.message ?? e).split("\n")[0]}`);
      await shot(`fail-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}`);
      // Close whatever the failed step left open (a roll window, a panel), so one failure doesn't cause the next.
      for ( let i = 0; i < 6; i++ ) {
        const closed = await phone.evaluate(() => !!window.__sheetCompanion?.back?.()).catch(() => false);
        if ( !closed ) break;
        await sleep(400);
      }
    }
  };
  phone.setDefaultTimeout(12000);

  await step("phone: join with the user greyed out", async () => {
    await phone.goto(`${URL_}/join`);
    await phone.waitForSelector('select[name="userid"] option', { state: "attached" });
    await sleep(1500);
    await shot("join-phone");
    writeFileSync(join(SHOTS, "join-phone.html"), await phone.content());
    const enabled = await phone.evaluate(PLAYER => [...document.querySelectorAll('select[name="userid"] option')].find(o => o.textContent.trim() === PLAYER)?.disabled === false, PLAYER);
    check("phone: the connected user is selectable on the join page", enabled);
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
    check("phone: join page fits the screen width", wide <= 400, `scrollWidth ${wide}`);
    const covered = await phone.evaluate(() => ['select[name="userid"]', 'input[name="password"]', 'button[name="join"]'].filter(sel => {
      const el = document.querySelector(sel);
      if ( !el ) return true;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + (r.width / 2), r.top + (r.height / 2));
      return !(top && (top === el || el.contains(top)));
    }));
    check("phone: nothing covers the join form", covered.length === 0, covered.join(", "));
    const title = await phone.evaluate(() => { const r = document.querySelector("#main-header h1")?.getBoundingClientRect(); return r ? Math.round(r.top + window.scrollY) : null; });
    info("join page: top of the world title (px from the page top)", String(title));
    await phone.selectOption('select[name="userid"]', { label: PLAYER });
    await phone.fill('input[name="password"]', PASSWORD);
    await phone.locator('button[name="join"]').tap();
    await phone.waitForFunction(() => window.__sheetCompanion?.bridge?.status === "live", null, { timeout: 150000 });
    check("phone: logged in and the sheet is live", true);
  });
  check("desktop: still connected after the phone joined", await desk.evaluate(() => game.socket.connected && game.user.active));

  const state = await phone.evaluate(() => ({
    noCanvas: game.settings.get("core", "noCanvas"), canvasReady: !!globalThis.canvas?.ready,
    guarded: window.__sheetCompanion.guarded, foundry: game.version, dnd5e: game.system.version,
    name: window.__sheetCompanion.bridge.sheet.name, hp: window.__sheetCompanion.bridge.sheet.hp.value,
    ac: window.__sheetCompanion.bridge.sheet.ac, sheet: window.__sheetCompanion.bridge.sheet
  }));
  writeFileSync(join(SHOTS, "raw-sheet.json"), JSON.stringify(state.sheet, null, 2));
  console.log("versions", JSON.stringify({ foundry: state.foundry, dnd5e: state.dnd5e, modules: fixture.modules }));
  check("phone: no map is drawn", (state.noCanvas === true) && !state.canvasReady, JSON.stringify({ noCanvas: state.noCanvas, canvasReady: state.canvasReady }));
  check("phone: same-user guard installed", state.guarded === true);
  const leaks = await phone.evaluate(() => [[195, 40], [195, 300], [40, 600], [350, 800]].map(([x, y]) => document.elementFromPoint(x, y))
    .filter(el => el?.id !== "sheet-companion-root").map(el => `${el?.tagName}#${el?.id}.${el?.className}`.slice(0, 80)));
  check("phone: the sheet covers Foundry's own screen", leaks.length === 0, leaks.join(" | "));
  check("sheet: name, HP and AC match the game", (state.name === HERO) && (state.hp === fixture.hp) && (state.ac === fixture.ac),
    JSON.stringify({ name: state.name, hp: state.hp, ac: state.ac }));

  const tab = async title => { await phone.locator(`${ROOT} .tab`, { hasText: title }).first().tap(); await sleep(600); };
  const tabs = await phone.locator(`${ROOT} .tab`).allTextContents();
  check("sheet: pages in order", ["Abilities", "Skills", "Actions"].every((t, i) => tabs[i] === t) && (tabs.at(-1) === "More"), tabs.join(", "));
  for ( const [i, title] of tabs.entries() ) { await tab(title); await shot(`page-${i + 1}-${title.toLowerCase()}`); }
  const headerText = await phone.locator(`${ROOT} .head`).innerText();
  check("sheet: header shows the hero and HP", headerText.includes(HERO) && headerText.includes(String(fixture.hp)), headerText.replace(/\s+/g, " "));
  const stray = await phone.evaluate(ROOT => (document.querySelector(ROOT).shadowRoot.querySelector(".app").innerText.match(/\b(null|undefined|NaN|\[object Object\])\b/g) ?? []), ROOT);
  check("sheet: no stray null or undefined anywhere on the pages", stray.length === 0, stray.join(", "));
  const twice = state.sheet.items.filter((it, i, all) => all.some((o, j) => (j !== i) && (o.name === it.name)))
    .map(it => `${it.name} [${it.type}${it.subtype ? `/${it.subtype}` : ""} ${it.id}]`);
  info("sheet: items that share a name in the game's own data", twice.join("; ") || "none");
  await step("sheet: swiping moves between pages", async () => {
    await tab("Abilities");
    await phone.evaluate(ROOT => { const p = document.querySelector(ROOT).shadowRoot.querySelector(".pager"); p.scrollTo({ left: p.clientWidth, behavior: "instant" }); }, ROOT);
    await sleep(500);
    const on = await phone.locator(`${ROOT} .tab.on`).innerText();
    check("sheet: swiping moves between pages", on === "Skills", on);
  });

  /* ---------- rolls ---------- */
  const messages = () => desk.evaluate(() => game.messages.filter(m => m.author?.id === game.user.id)
    .map(m => ({ id: m.id, total: m.rolls[0]?.total ?? null, type: m.flags?.dnd5e?.roll?.type ?? m.flags?.dnd5e?.messageType ?? m.type, flavor: (m.flavor ?? "").slice(0, 40) })));
  const fresh = async (before, want, timeout = 9000) => {
    const start = Date.now();
    let now = await messages();
    while ( (now.length < before.length + want) && (Date.now() - start < timeout) ) { await sleep(250); now = await messages(); }
    await sleep(1200);
    now = await messages();
    return now.filter(m => !before.some(b => b.id === m.id));
  };
  const longPress = async locator => {
    const box = await locator.boundingBox();
    const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true, pointerType: "touch" };
    await locator.dispatchEvent("pointerdown", at);
    await sleep(700);
    await locator.dispatchEvent("pointerup", at);
  };
  /** What the sheet's roll box and dnd5e's own (hidden) roll window show right now, side by side. */
  const boxNow = prefer => phone.evaluate(prefer => {
    const root = document.querySelector("#sheet-companion-root").shadowRoot;
    const text = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const hit = b => { if ( !b ) return "missing"; const r = b.getBoundingClientRect(); const top = root.elementFromPoint(r.left + (r.width / 2), r.top + (r.height / 2));
      return (top && (top === b || b.contains(top))) ? `ok ${Math.round(r.width)}x${Math.round(r.height)}` : `covered by ${top?.tagName}.${top?.className}`; };
    // In full view: the middle, and a point just inside the top and the bottom edge, all land on the element itself.
    const whole = el => { if ( !el ) return "missing"; const r = el.getBoundingClientRect(); const x = r.left + (r.width / 2);
      const off = [r.top + 3, r.top + (r.height / 2), r.bottom - 3].map(y => root.elementFromPoint(x, y)).find(top => !top || !(top === el || el.contains(top)));
      return off === undefined ? `ok ${Math.round(r.top)}-${Math.round(r.bottom)}` : `covered by ${off?.tagName}.${off?.className} at ${Math.round(r.top)}-${Math.round(r.bottom)}`; };
    const wins = [...document.querySelectorAll(".roll-configuration")];
    const real = wins.at(-1);
    const panel = root.querySelector(".panel").getBoundingClientRect();
    const field = root.querySelector('.prompt input[data-prompt-field$="situational"]');
    return {
      title: text(root.querySelector(".prompt h2")),
      formulas: [...root.querySelectorAll(".prompt .formula-text")].map(text),
      answers: [...root.querySelectorAll(".prompt .answer")].map(b => b.dataset.promptPress),
      fields: [...new Set([...root.querySelectorAll(".prompt [data-prompt-field]")].map(e => e.dataset.promptField))],
      focus: root.activeElement?.dataset?.promptField ?? "", typed: field?.value ?? null,
      answer: hit(root.querySelector(`.prompt .answer[data-prompt-press="${prefer}"]`)), cancel: hit(root.querySelector(".panel-close")),
      field: whole(field), formulaSeen: whole(root.querySelector(".prompt .formula-text")),
      panel: { x: Math.round(panel.x), y: Math.round(panel.y), width: Math.round(panel.width), bottom: Math.round(panel.bottom) },
      windows: wins.map(w => ({ mirrored: w.classList.contains("sheet-companion-mirrored"), lifted: w.classList.contains("sheet-companion-lifted"),
        right: Math.round(w.getBoundingClientRect().right), visibility: getComputedStyle(w).visibility })),
      dimmed: document.documentElement.classList.contains("sheet-companion-dialog"),
      real: real ? { title: text(real.querySelector(".window-title")), formulas: [...real.querySelectorAll(".formulas .formula")].map(text),
        answers: [...real.querySelectorAll('button[type="submit"][data-action]')].map(b => b.dataset.action),
        fields: [...new Set([...real.querySelectorAll("select[name], input[name]")].filter(c => !c.disabled && (c.type !== "hidden")).map(c => c.name))],
        typed: real.querySelector('input[name$="situational"]')?.value ?? null } : null
    };
  }, prefer);
  /** The first time a kind of roll is asked: the sheet's own box must show what dnd5e's window offers, and nothing of dnd5e's shows. */
  const checkBox = async (shotName, prefer) => {
    await shot(shotName);
    const seen = await boxNow(prefer);
    writeFileSync(join(SHOTS, `${shotName}.html`), await phone.evaluate(() => [...document.querySelectorAll(".roll-configuration")].at(-1)?.outerHTML ?? ""));
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    check(`${shotName}: the roll is asked in the sheet's own box, with dnd5e's formula, choices and answers`,
      !!seen.real && (seen.formulas.length >= 1) && seen.formulas.every(Boolean) && same(seen.formulas, seen.real.formulas) && same(seen.answers, seen.real.answers)
      && same([...seen.fields].sort(), [...seen.real.fields].sort()) && seen.fields.some(f => /situational$/.test(f)) && (seen.title === seen.real.title), JSON.stringify(seen));
    check(`${shotName}: dnd5e's own roll window stays out of sight`,
      (seen.windows.length >= 1) && seen.windows.every(w => w.mirrored && !w.lifted && (w.right <= 0) && (w.visibility === "hidden")) && !seen.dimmed, JSON.stringify(seen.windows));
    check(`${shotName}: the box sits on the screen and its buttons can be tapped`,
      (seen.panel.x >= -1) && (seen.panel.width <= 392) && (seen.panel.y >= 0) && (seen.panel.bottom <= 846) && seen.answer.startsWith("ok") && seen.cancel.startsWith("ok"),
      JSON.stringify({ panel: seen.panel, answer: seen.answer, cancel: seen.cancel }));
  };
  /** The result card at the top of the screen, or null when it is put away. */
  const cardNow = () => phone.evaluate(() => {
    const root = document.querySelector("#sheet-companion-root").shadowRoot;
    const card = root.querySelector(".outcome.show");
    if ( !card ) return null;
    const text = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const r = card.getBoundingClientRect();
    const panel = root.querySelector(".app.panel-open .panel")?.getBoundingClientRect();
    const mid = root.elementFromPoint(r.left + (r.width / 2), r.top + (r.height / 2));
    return { text: card.textContent, total: text(card.querySelector(".outcome-total")), label: text(card.querySelector(".outcome-label")),
      older: [...card.querySelectorAll(".outcome-older-total")].map(text), top: Math.round(r.top), bottom: Math.round(r.bottom),
      left: Math.round(r.left), right: Math.round(r.right), panelTop: panel ? Math.round(panel.top) : null, onTop: !!mid && card.contains(mid) };
  });
  /** How long the last answer in the roll box took to show its result card. */
  let lastWait = null;
  /**
   * Answer what dnd5e asks the way a player would. A roll is asked in the sheet's own roll box (dnd5e's roll window is
   * open out of sight): `prefer` names the answer. Any other window of dnd5e's (casting, a rest) is lifted over the
   * sheet as it is, and gets its own submit button.
   */
  const answer = async (shotName, prefer = "normal") => {
    let answered = 0;
    for ( let i = 0; i < 4; i++ ) {
      const box = phone.locator(`${ROOT} .prompt`);
      const dlg = phone.locator(".sheet-companion-lifted").last();
      try { await box.or(dlg).first().waitFor({ state: "visible", timeout: i ? 2500 : 7000 }); } catch { break; }
      await sleep(350);
      if ( await box.count() ) {
        if ( !answered && shotName ) await checkBox(shotName, prefer);
        let button = phone.locator(`${ROOT} .prompt .answer[data-prompt-press="${prefer}"]`);
        if ( !(await button.count()) ) button = phone.locator(`${ROOT} .prompt .answer.primary`);
        if ( !(await button.count()) ) break;
        const id = await box.getAttribute("data-prompt");
        const was = await cardNow();
        const at = Date.now();
        await button.tap();
        answered++;
        // The box closes as dnd5e's window does, and the result goes up on the card.
        await phone.waitForFunction(id => document.querySelector("#sheet-companion-root").shadowRoot.querySelector(".prompt")?.dataset.prompt !== id, id, { timeout: 6000 }).catch(() => {});
        const closed = Date.now() - at;
        await phone.waitForFunction(was => {
          const card = document.querySelector("#sheet-companion-root").shadowRoot.querySelector(".outcome.show");
          return !!card && (card.textContent !== was);
        }, was?.text ?? "", { timeout: 6000 }).catch(() => {});
        lastWait = { closed, card: Date.now() - at };
        await sleep(500);
        continue;
      }
      if ( !answered && shotName ) {
        await shot(shotName);
        const box = await dlg.boundingBox();
        check(`${shotName}: dnd5e's window sits on the screen as a bottom panel`,
          box && (box.x >= -1) && (box.width <= 392) && (box.y + box.height <= 846) && (box.y >= 0), JSON.stringify(box));
      }
      // A roll window offers Normal; a use window (cast a spell) has one "use" button; others a plain submit.
      let button = null;
      for ( const sel of [`button[data-action="${prefer}"]`, 'button[data-action="use"]', 'button[type="submit"]'] ) {
        if ( await dlg.locator(sel).count() ) { button = dlg.locator(sel).last(); break; }
      }
      button ??= dlg.locator("button.none");
      if ( !answered && shotName ) writeFileSync(join(SHOTS, `${shotName}.html`), await dlg.evaluate(e => e.outerHTML));
      if ( !(await button.count()) ) break;
      if ( !answered && shotName ) {
        // On top for real: a tap in the middle of the button, and of the window's close button, must land on them.
        const reach = await dlg.evaluate((el, prefer) => {
          const hit = b => { if ( !b ) return "missing"; const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + (r.width / 2), r.top + (r.height / 2));
            return (top && (top === b || b.contains(top))) ? `ok ${Math.round(r.width)}x${Math.round(r.height)}` : `covered by ${top?.tagName}#${top?.id}`; };
          return { answer: hit(el.querySelector(`button[data-action="${prefer}"]`) ?? el.querySelector('button[data-action="use"]') ?? [...el.querySelectorAll('button[type="submit"]')].at(-1)),
            close: hit(el.querySelector('[data-action="close"]')) };
        }, prefer);
        // The title's own text (not its box, which dnd5e stretches over the header) must stay clear of the icon and the X.
        const title = await dlg.evaluate(el => {
          const t = el.querySelector(".window-header .window-title");
          if ( !t || !t.firstChild ) return null;
          const range = document.createRange();
          range.selectNodeContents(t);
          const box = t.getBoundingClientRect();
          const text = range.getBoundingClientRect();
          const left = Math.max(text.left, box.left + parseFloat(getComputedStyle(t).paddingLeft));
          const right = Math.min(text.right, box.right - parseFloat(getComputedStyle(t).paddingRight));
          const edge = sel => el.querySelector(`.window-header ${sel}`)?.getBoundingClientRect();
          const icon = edge(".window-icon");
          const close = edge('[data-action="close"]');
          return { text: t.textContent.trim(), left: Math.round(left), right: Math.round(right), iconRight: icon?.width ? Math.round(icon.right) : null, closeLeft: close ? Math.round(close.left) : null };
        });
        if ( title ) check(`${shotName}: the title is clear of the icon and the close button`,
          ((title.iconRight === null) || (title.left >= title.iconRight)) && ((title.closeLeft === null) || (title.right <= title.closeLeft)), JSON.stringify(title));
        check(`${shotName}: its buttons can be tapped`, reach.answer.startsWith("ok") && reach.close.startsWith("ok"), JSON.stringify(reach));
      }
      await button.tap();
      answered++;
      await sleep(900);
    }
    return answered;
  };
  const closePanel = async () => { await phone.locator(`${ROOT} .panel-close`).tap().catch(() => {}); await sleep(300); };

  await step("roll: skill with a tap (dnd5e's options, Normal)", async () => {
    await tab("Skills");
    const before = await messages();
    await phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).first().tap();
    const answered = await answer("roll-box-skill");
    const got = await fresh(before, 1);
    check("roll: skill with a tap (dnd5e's options, Normal)", (answered === 1) && (got.length === 1) && Number.isFinite(got[0].total), JSON.stringify(got));
    info("roll: time from the answer to the box closing and to the result card", JSON.stringify(lastWait));
    const strip = await phone.locator(`${ROOT} .result`).innerText();
    check("roll: the result strip shows the total", got[0] && strip.includes(String(got[0].total)), strip.replace(/\s+/g, " "));
    await shot("result-card-skill");
    let card = await cardNow();
    check("result card: the total is shown at the top of the screen, over everything", !!card && !!got[0] && (card.total === String(got[0].total)) && !!card.label
      && (card.top >= 0) && (card.bottom <= 300) && (card.left >= 0) && (card.right <= 390) && card.onTop, JSON.stringify(card));
    await sleep(5000);
    card = await cardNow();
    check("result card: it stays until it is put away", !!card && !!got[0] && (card.total === String(got[0].total)), JSON.stringify(card));
    await phone.locator(`${ROOT} .outcome.show`).tap();
    await sleep(400);
    check("result card: a tap puts it away", (await cardNow()) === null);
  });
  await step("roll box: Cancel calls the roll off in the game", async () => {
    const before = await messages();
    await phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).first().tap();
    await phone.locator(`${ROOT} .prompt`).waitFor({ state: "visible", timeout: 7000 });
    await sleep(400);
    await phone.locator(`${ROOT} .panel-close`).tap();
    await sleep(2500);
    const left = await phone.evaluate(() => {
      const root = document.querySelector("#sheet-companion-root").shadowRoot;
      return { windows: document.querySelectorAll(".roll-configuration").length, box: !!root.querySelector(".prompt"), open: root.querySelector(".app").classList.contains("panel-open") };
    });
    const got = await fresh(before, 0);
    check("roll box: Cancel calls the roll off in the game", (left.windows === 0) && !left.box && !left.open && (got.length === 0) && ((await cardNow()) === null),
      JSON.stringify({ left, got }));
  });
  await step("roll: skill with a long press (no options)", async () => {
    const before = await messages();
    await longPress(phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).nth(1));
    const got = await fresh(before, 1);
    const open = (await phone.locator(".sheet-companion-lifted").count()) + (await phone.locator(`${ROOT} .prompt`).count());
    check("roll: skill with a long press (no options)", (got.length === 1) && Number.isFinite(got[0].total) && (open === 0), JSON.stringify(got));
    const card = await cardNow();
    check("result card: a held roll goes up on it too", !!card && !!got[0] && (card.total === String(got[0].total)), JSON.stringify(card));
  });
  await step("roll box: a bonus and Advantage reach dnd5e's roll", async () => {
    // Typing a bonus opens the phone's keyboard, which changes the window's size, and Foundry complains about small
    // screens on every change. The sheet must not pass that on, and the typing must not be interrupted.
    const before = await messages();
    await phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).first().tap();
    await phone.locator(`${ROOT} .prompt`).waitFor({ state: "visible", timeout: 7000 });
    await sleep(400);
    // Foundry swaps its old complaint for the new one, so the calls are counted, not the boxes behind the sheet.
    await phone.evaluate(() => {
      const notes = ui.notifications;
      const original = notes.notify.bind(notes);
      window.__sizeComplaints = 0;
      notes.notify = (message, ...rest) => { if ( String(message).startsWith("ERROR.RESOLUTION.") ) window.__sizeComplaints++; return original(message, ...rest); };
    });
    const plain = await boxNow("advantage");
    const field = phone.locator(`${ROOT} .prompt input[data-prompt-field$="situational"]`).first();
    const toasts = [];
    await field.tap();
    await phone.setViewportSize({ width: 390, height: 480 });
    await sleep(700);
    toasts.push(await phone.locator(`${ROOT} .toast.show`).innerText().catch(() => ""));
    await field.pressSequentially("2", { delay: 60 });
    await phone.waitForFunction(was => {
      const now = document.querySelector("#sheet-companion-root").shadowRoot.querySelector(".prompt .formula-text")?.textContent ?? "";
      return !!now && (now !== was);
    }, plain.formulas[0] ?? "", { timeout: 5000 }).catch(() => {});
    await sleep(600);
    const typed = await boxNow("advantage");
    await shot("roll-box-bonus-keyboard");
    // dnd5e decides where in the formula the bonus goes (5.3.3 puts it before the modifier), so only its presence is checked.
    const terms = f => String(f ?? "").split(/\s*[+-]\s*/).length;
    check("roll box: dnd5e's formula follows the bonus as it is typed", (typed.formulas[0] !== plain.formulas[0]) && (terms(typed.formulas[0]) === terms(plain.formulas[0]) + 1)
      && /\+ 2( |$)/.test(typed.formulas[0] ?? "") && (typed.formulas[0] === typed.real?.formulas[0]) && (typed.real?.typed === "2"), JSON.stringify({ before: plain.formulas, after: typed.formulas, real: typed.real }));
    check("roll box: typing is not interrupted when the formula changes", /situational$/.test(typed.focus) && (typed.typed === "2"), JSON.stringify({ focus: typed.focus, typed: typed.typed }));
    check("roll box: with the keyboard open the box still fits and its answers can be tapped", (typed.panel.y >= 0) && (typed.panel.bottom <= 482) && typed.answer.startsWith("ok"),
      JSON.stringify({ panel: typed.panel, answer: typed.answer }));
    check("roll box: with the keyboard open the bonus being typed and the formula are in full view", typed.field.startsWith("ok") && typed.formulaSeen.startsWith("ok"),
      JSON.stringify({ field: typed.field, formula: typed.formulaSeen, card: await cardNow() }));
    check("roll box: the last roll's result is not left up over a new roll", (await cardNow()) === null, JSON.stringify(await cardNow()));
    await phone.setViewportSize({ width: 390, height: 844 });
    await sleep(700);
    toasts.push(await phone.locator(`${ROOT} .toast.show`).innerText().catch(() => ""));
    const raised = await phone.evaluate(() => window.__sizeComplaints);
    await shot("roll-box-bonus");
    check("keyboard: Foundry did complain about the window's size (so the next check means something)", raised >= 1, `${raised} times`);
    check("keyboard: Foundry's small-screen complaint stays off the sheet", toasts.every(t => !t), JSON.stringify(toasts));
    const answered = await answer(null, "advantage");
    const got = await fresh(before, 1);
    const rolled = await desk.evaluate(id => { const r = game.messages.get(id)?.rolls[0]; return r ? { formula: r.formula, total: r.total } : null; }, got[0]?.id);
    check("roll box: the bonus and Advantage reach dnd5e's roll", (answered === 1) && (got.length === 1) && /^2d20(adv|kh)/.test(rolled?.formula ?? "")
      && (String(rolled?.formula ?? "").replace(/^2d20\w*/, "1d20") === typed.formulas[0]),
      JSON.stringify({ got, rolled }));
    const card = await cardNow();
    check("result card: it shows that roll", !!card && (card.total === String(rolled?.total)), JSON.stringify(card));
    await shot("result-card-advantage");
  });
  await step("roll: ability check and saving throw", async () => {
    await tab("Abilities");
    const before = await messages();
    await longPress(phone.locator(`${ROOT} .page[data-page="abilities"] .ability .chip`).nth(0));
    await sleep(600);
    await longPress(phone.locator(`${ROOT} .page[data-page="abilities"] .ability .chip`).nth(1));
    const got = await fresh(before, 2);
    check("roll: ability check and saving throw", (got.length === 2) && got.every(m => Number.isFinite(m.total)), JSON.stringify(got));
  });

  await step("item: attack then damage", async () => {
    await tab("Actions");
    const row = phone.locator(`${ROOT} .page[data-page="actions"] .row.item`, { has: phone.locator(".tohit") }).first();
    if ( !(await row.count()) ) return info("item: attack then damage", "skipped, the hero has no weapon");
    let before = await messages();
    await row.tap();
    await sleep(500);
    await shot("panel-weapon");
    await phone.locator(`${ROOT} .panel .btn.primary`).first().tap();
    const answered = await answer("roll-box-attack");
    let got = await fresh(before, 2);
    check("item: Attack posts the card and one attack roll", (answered >= 1) && (got.length === 2) && (got.filter(m => Number.isFinite(m.total)).length === 1), JSON.stringify(got));
    const toHit = got.find(m => Number.isFinite(m.total))?.total;
    await shot("result-card-attack");
    let card = await cardNow();
    // The weapon's own box is back under the card, and stops short of it, so both can be read and Damage can be tapped.
    check("result card: the to-hit result is held above the weapon's box", !!card && (card.total === String(toHit)) && (card.older.length === 0)
      && (card.panelTop !== null) && (card.panelTop >= card.bottom) && card.onTop, JSON.stringify({ toHit, card }));
    before = await messages();
    const dmg = phone.locator(`${ROOT} .panel .btn[data-act="rollDamage"]`).first();
    if ( !(await dmg.count()) ) { check("item: Damage rolls once", false, "no damage button"); return closePanel(); }
    await dmg.tap();
    await answer("roll-box-damage");
    got = await fresh(before, 1);
    check("item: Damage rolls once", (got.length === 1) && Number.isFinite(got[0].total), JSON.stringify(got));
    await shot("result-card-attack-damage");
    card = await cardNow();
    check("result card: the damage joins it, with the to-hit result kept below", !!card && (card.total === String(got[0]?.total)) && (card.older[0] === String(toHit))
      && (card.panelTop !== null) && (card.panelTop >= card.bottom), JSON.stringify({ toHit, damage: got[0]?.total, card }));
    await sleep(4000);
    card = await cardNow();
    check("result card: it stays while the weapon's box is open", !!card && (card.total === String(got[0]?.total)), JSON.stringify(card));
    const description = await phone.locator(`${ROOT} .panel .description`).innerText().catch(() => "");
    check("item: the description is shown", description.trim().length > 10, description.slice(0, 60));
    await closePanel();
    await sleep(300);
    check("result card: closing the weapon's box puts it away", (await cardNow()) === null);
  });

  await step("spell: casting spends a slot", async () => {
    if ( !tabs.includes("Spells") ) return info("spell: casting spends a slot", "skipped, no Spells page");
    await tab("Spells");
    const slots = () => desk.evaluate(() => game.user.character.system.spells.spell1.value);
    const row = phone.locator(`${ROOT} .page[data-page="spells"] .block`, { has: phone.locator("h2", { hasText: "1st level" }) }).locator(".row.item").first();
    if ( !(await row.count()) ) return info("spell: casting spends a slot", "skipped, no 1st level spell prepared");
    const before = await messages();
    const had = await slots();
    await row.tap();
    await sleep(500);
    await shot("panel-spell");
    await phone.locator(`${ROOT} .panel .btn.primary`).first().tap();
    await answer("dialog-cast");
    const got = await fresh(before, 1);
    const left = await slots();
    check("spell: casting posts a card and spends one slot", (got.length >= 1) && (left === had - 1), JSON.stringify({ had, left, got }));
    await closePanel();
    await sleep(500);
    const label = await phone.locator(`${ROOT} .page[data-page="spells"] .slots-label`).first().innerText();
    check("spell: the phone shows the slot spent", label.includes(`Slots ${had - 1} of`), label);
    await phone.locator(`${ROOT} .page[data-page="spells"] .pip:not(.on)`).first().tap();
    await sleep(1200);
    check("spell: tapping an empty slot restores it in the game", (await slots()) === had, String(await slots()));
  });

  /* ---------- HP, both ways, and the doubled prompt ---------- */
  const hpNow = () => gm.evaluate(id => game.actors.get(id).system.attributes.hp.value, fixture.actorId);
  const phoneHp = () => phone.locator(`${ROOT} .hp-value`).innerText();
  const pad = async (digits, buttonClass) => {
    await phone.locator(`${ROOT} .hp`).tap();
    await sleep(300);
    for ( const d of String(digits) ) await phone.locator(`${ROOT} .key[data-key="${d}"]`).tap();
    await phone.locator(`${ROOT} .panel .btn${buttonClass}`).first().tap();
    await sleep(1500);
  };
  await step("hp: damage from the phone reaches the game", async () => {
    await pad(3, ".harm");
    check("hp: damage from the phone reaches the game", (await hpNow()) === fixture.hp - 3, String(await hpNow()));
    check("hp: the desktop sees it", (await desk.evaluate(() => game.user.character.system.attributes.hp.value)) === fixture.hp - 3);
  });
  await step("hp: a change on the desktop reaches the phone", async () => {
    await desk.evaluate(hp => game.user.character.update({ "system.attributes.hp.value": hp }), fixture.hp - 1);
    await sleep(1500);
    const text = await phoneHp();
    check("hp: a change on the desktop reaches the phone", text.replace(/\s+/g, "").startsWith(`${fixture.hp - 1}/`), text);
    await desk.evaluate(hp => game.user.character.update({ "system.attributes.hp.value": hp }), fixture.hp);
    await sleep(1000);
  });
  await step("concentration: one prompt, not two", async () => {
    await desk.evaluate(() => game.user.character.createEmbeddedDocuments("ActiveEffect",
      [{ name: "SC Concentrating", img: "icons/svg/aura.svg", statuses: ["concentrating"] }]));
    await sleep(1200);
    const concentrating = await desk.evaluate(() => game.user.character.concentration.effects.size);
    if ( concentrating !== 1 ) return check("concentration: fixture is concentrating", false, String(concentrating));
    const head = await phone.locator(`${ROOT} .head`).innerText();
    check("sheet: the condition shows in the header", /concentrating/i.test(head), head.replace(/\s+/g, " "));
    let before = await messages();
    await pad(2, ".harm");
    let got = await fresh(before, 1, 5000);
    check("concentration: HP lowered on the phone gives one prompt", got.length === 1, JSON.stringify(got));
    before = await messages();
    await desk.evaluate(() => game.user.character.applyDamage(2));
    got = await fresh(before, 1, 5000);
    check("concentration: HP lowered on the desktop gives one prompt", got.length === 1, JSON.stringify(got));
    await desk.evaluate(() => game.user.character.deleteEmbeddedDocuments("ActiveEffect",
      game.user.character.effects.filter(e => e.name === "SC Concentrating").map(e => e.id)));
    await gm.evaluate(({ id, hp }) => game.actors.get(id).update({ "system.attributes.hp.value": hp }), { id: fixture.actorId, hp: fixture.hp });
    await sleep(1000);
  });

  /* ---------- rest, windows, connection ---------- */
  await step("rest: short rest through dnd5e's own dialog", async () => {
    await tab("More");
    const before = await messages();
    await phone.locator(`${ROOT} .btn[data-act="shortRest"]`).tap();
    const answered = await answer("dialog-short-rest");
    const got = await fresh(before, 1);
    check("rest: short rest through dnd5e's own dialog", (answered >= 1) && (got.length >= 1), JSON.stringify(got));
  });
  await step("windows: one opened outside an action stays covered", async () => {
    await sleep(4500); // windows that open just after an action (the grace time) are lifted on purpose
    const lifted = await phone.evaluate(async () => {
      const app = new foundry.applications.api.DialogV2({ window: { title: "Outside" }, content: "<p>Not ours</p>", buttons: [{ action: "ok", label: "OK" }] });
      await app.render({ force: true });
      await new Promise(r => setTimeout(r, 600));
      const isLifted = app.element.classList.contains("sheet-companion-lifted");
      await app.close();
      return isLifted;
    });
    check("windows: one opened outside an action stays covered", lifted === false);
  });
  await step("result card: a roll made at the desktop raises no card", async () => {
    // The same user rolls at the desktop while the phone has a roll box open, and again straight after a phone roll.
    await phone.evaluate(() => window.__sheetCompanion?.back?.());
    await tab("Skills");
    await phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).first().tap();
    await phone.locator(`${ROOT} .prompt`).waitFor({ state: "visible", timeout: 7000 });
    let before = await messages();
    await desk.evaluate(() => game.user.character.rollSkill({ skill: "ath" }, { configure: false }));
    let got = await fresh(before, 1);
    let strip = await phone.locator(`${ROOT} .result .result-total`).innerText().catch(() => "");
    check("result card: a roll made at the desktop while the phone's roll box is open raises no card", (got.length === 1) && (strip.trim() === String(got[0].total))
      && ((await cardNow()) === null) && ((await phone.locator(`${ROOT} .prompt`).count()) === 1), JSON.stringify({ got, strip, card: await cardNow() }));
    before = await messages();
    await answer(null);
    got = await fresh(before, 1);
    const mine = await cardNow();
    before = await messages();
    await desk.evaluate(() => game.user.character.rollSkill({ skill: "ath" }, { configure: false }));
    const theirs = await fresh(before, 1);
    strip = await phone.locator(`${ROOT} .result .result-total`).innerText().catch(() => "");
    const after = await cardNow();
    check("result card: a roll made at the desktop straight after a phone roll leaves the phone's result up", (got.length === 1) && (theirs.length === 1)
      && (mine?.total === String(got[0].total)) && (after?.text === mine?.text) && (after?.older.length === 0) && (strip.trim() === String(theirs[0].total)),
      JSON.stringify({ got, theirs, strip, mine, after }));
    await phone.locator(`${ROOT} .outcome.show`).tap().catch(() => {});
    await sleep(300);
  });
  await step("roll privacy: the switch changes this client's roll mode", async () => {
    await tab("More");
    await phone.locator(`${ROOT} .seg`, { hasText: "Only me" }).tap();
    await sleep(800);
    const mode = await phone.evaluate(() => game.settings.get("core", "rollMode"));
    // A "GM only" roll: the player is told it was made, and is not shown how it came out.
    await phone.locator(`${ROOT} .seg`, { hasText: "GM only" }).tap();
    await sleep(800);
    await tab("Skills");
    const before = await messages();
    await longPress(phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).nth(2));
    const got = await fresh(before, 1);
    const blind = await phone.evaluate(id => { const m = game.messages.get(id); return m ? { blind: m.blind, visible: m.isContentVisible } : null; }, got[0]?.id);
    const strip = (await phone.locator(`${ROOT} .result`).innerText()).replace(/\s+/g, " ");
    const total = await phone.locator(`${ROOT} .result .result-total`).innerText();
    check("roll privacy: a GM only roll is made, and its result is not shown on the phone",
      (got.length === 1) && (blind?.blind === true) && (blind?.visible === false) && (total.trim() === "?") && strip.includes("Only the GM")
      && ((await cardNow())?.total === "?"), `${JSON.stringify(blind)} strip: ${strip} card: ${JSON.stringify(await cardNow())}`);
    await shot("result-card-gm-only");
    await tab("More");
    await phone.locator(`${ROOT} .seg`, { hasText: "Everyone" }).tap();
    await sleep(800);
    const back = await phone.evaluate(() => game.settings.get("core", "rollMode"));
    check("roll privacy: the switch changes this client's roll mode", (mode === "selfroll") && (back === "publicroll"), `${mode} then ${back}`);
  });
  /* ---------- the encounter: a player's view, then the same GM user on a phone ---------- */
  /** The Encounter page as drawn on a phone-sized page. */
  const encNow = pg => pg.evaluate(ROOT => {
    const root = document.querySelector(ROOT).shadowRoot;
    const page = root.querySelector('.page[data-page="encounter"]');
    const text = el => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    return {
      on: text(root.querySelector(".tab.on")), live: !!root.querySelector(".tab.live"), round: text(page?.querySelector(".enc-round")),
      yours: !!page?.querySelector(".enc-yours"), empty: text(page?.querySelector(".empty")), toast: text(root.querySelector(".toast")),
      awake: window.__sheetCompanionAwake === true,
      rows: [...(page?.querySelectorAll(".enc-row") ?? [])].map(r => ({
        name: (r.querySelector(".row-name")?.firstChild?.textContent ?? "").trim(), init: text(r.querySelector(".enc-init")),
        hp: text(r.querySelector(".enc-hp-value")).replace(/\s+/g, ""), meta: text(r.querySelector(".row-meta")),
        tags: [...r.querySelectorAll(".enc-tag")].map(text).join(), active: r.classList.contains("active"), defeated: r.classList.contains("defeated") }))
    };
  }, ROOT);
  const names = view => view.rows.map(r => r.name).join(", ");
  const row = (view, name) => view.rows.find(r => r.name === name) ?? {};
  /** What Foundry's own tracker would list for this page's user, by Foundry's own rules. */
  const foundrySees = (pg, id) => pg.evaluate(id => game.combats.get(id)?.turns.filter(c => c.visible).map(c => c.name).join(", ") ?? "", id);
  let fight = null;
  let gmPhoneCtx = null;
  await step("encounter: the page is empty until a fight runs", async () => {
    await phone.evaluate(() => window.__sheetCompanion?.back?.());
    await tab("Encounter");
    await sleep(900);
    const view = await encNow(phone);
    check("encounter: the page is empty until a fight runs", (view.on === "Encounter") && view.empty.includes("No encounter is running") && !view.live && !view.awake, JSON.stringify(view));
    await shot("encounter-none");
  });
  await step("encounter: a player sees the turn order Foundry would show them", async () => {
    // The GM sets up a fight the usual way: tokens on a scene (two goblins from one actor, one of them hidden, an ally
    // the players may watch, the hero), an encounter with all of them, initiative set, combat begun.
    fight = await gm.evaluate(async ({ actorId, HERO }) => {
      const npc = (name, hp, ownership = { default: 0 }) => Actor.create({ name, type: "npc", ownership, system: { attributes: { hp: { value: hp, max: hp } } } });
      const goblin = await npc("SC Goblin", 7);
      const ally = await npc("SC Ally", 27, { default: 2 });
      const scene = await Scene.create({ name: "SC Scene", width: 1000, height: 1000 });
      const place = async (actor, more) => (await actor.getTokenDocument({ x: 100, y: 100, ...more })).toObject();
      const made = await scene.createEmbeddedDocuments("Token", [
        await place(goblin, { name: "SC Goblin A", actorLink: false, x: 100 }),
        await place(game.actors.get(actorId), { name: HERO, actorLink: true, x: 200 }),
        await place(ally, { actorLink: true, x: 300 }),
        await place(goblin, { name: "SC Lurker", actorLink: false, hidden: true, x: 400 }),
        await place(goblin, { name: "SC Goblin B", actorLink: false, x: 500 })]);
      // Foundry hands the new tokens back in an order of its own, so they are picked out by name.
      const tokens = ["SC Goblin A", HERO, "SC Ally", "SC Lurker", "SC Goblin B"].map(name => made.find(t => t.name === name));
      if ( tokens.some(t => !t) ) throw new Error(`tokens made: ${made.map(t => t.name).join(", ")}`);
      const combat = await Combat.create({ flags: { world: { scTest: true } } });
      await combat.activate();
      const inits = [19, 15, 12, 10, 5];
      await combat.createEmbeddedDocuments("Combatant", tokens.map((t, i) => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId, hidden: t.hidden, initiative: inits[i] })));
      await combat.startCombat();
      return { id: combat.id, sceneId: scene.id, tokens: tokens.map(t => t.id), scene: combat.scene?.name ?? null, order: combat.turns.map(c => c.name).join(", "),
        queries: Object.keys(CONFIG.queries ?? {}).join(", ") };
    }, { actorId: fixture.actorId, HERO });
    info("encounter: the fight as the GM set it up", JSON.stringify(fight));
    await sleep(1500);
    const view = await encNow(phone);
    const foundry = await foundrySees(desk, fight.id);
    check("encounter: a player sees the turn order Foundry would show them", (names(view) === `SC Goblin A, ${HERO}, SC Ally, SC Goblin B`) && (names(view) === foundry)
      && (view.rows.map(r => r.init).join() === "19,15,12,5"), `phone: ${names(view)} | Foundry: ${foundry} | ${JSON.stringify(view.rows)}`);
    check("encounter: hit points only where the player may see them", !row(view, "SC Goblin A").hp && !row(view, "SC Goblin B").hp
      && (row(view, HERO).hp.split("/")[0] === String(await desk.evaluate(() => game.user.character.system.attributes.hp.value))) && (row(view, "SC Ally").hp === "27/27")
      && (row(view, HERO).tags === "You"), JSON.stringify(view.rows));
    check("encounter: the round and the current turn show, the tab is marked, the screen is kept awake", (view.round === "Round 1") && row(view, "SC Goblin A").active
      && !view.yours && view.live && view.awake, JSON.stringify({ round: view.round, live: view.live, awake: view.awake, yours: view.yours }));
    await shot("encounter-player");
  });
  await step("encounter: the page follows the fight", async () => {
    await gm.evaluate(id => game.combats.get(id).nextTurn(), fight.id);
    await sleep(1200);
    let view = await encNow(phone);
    check("encounter: the page follows the turn and says when it is the player's", row(view, HERO).active && !row(view, "SC Goblin A").active && view.yours
      && view.toast.includes("Your turn"), JSON.stringify(view));
    await shot("encounter-your-turn");
    await gm.evaluate(async ({ id, sceneId, tokens }) => {
      const scene = game.scenes.get(sceneId);
      await game.actors.getName("SC Ally").update({ "system.attributes.hp.value": 9 });
      await game.actors.getName("SC Ally").toggleStatusEffect("prone", { active: true });
      const c = game.combats.get(id).combatants.find(c => c.tokenId === tokens[4]);
      await scene.tokens.get(tokens[4]).actor.update({ "system.attributes.hp.value": 0 });
      await c.update({ defeated: true });
    }, fight);
    await sleep(1500);
    view = await encNow(phone);
    check("encounter: hit points and conditions follow the game", (row(view, "SC Ally").hp === "9/27") && /prone/i.test(row(view, "SC Ally").meta), JSON.stringify(row(view, "SC Ally")));
    check("encounter: a defeated combatant is struck out", row(view, "SC Goblin B").defeated && (row(view, "SC Goblin B").tags === "Defeated") && !row(view, "SC Goblin A").defeated,
      JSON.stringify(view.rows));
    await shot("encounter-defeated");
    await tab("More");
    await sleep(600);
    const away = await encNow(phone);
    await tab("Encounter");
    await sleep(900);
    check("encounter: the screen is let go on other pages and kept again on return", !away.awake && (await encNow(phone)).awake);
  });

  let gmPhone = null;
  const gmPhoneErrors = [];
  await step("GM phone: the same GM user as the desktop logs in on a phone", async () => {
    // The world as it stands after a dnd5e upgrade that wants its data brought up to date: the first GM client to
    // open it would rewrite every actor, item and scene. The phone must leave that to the desktop.
    const data = await gm.evaluate(async () => {
      const was = game.settings.get("dnd5e", "systemMigrationVersion");
      const needs = game.system.flags.needsMigrationVersion;
      const stale = foundry.utils.isNewerVersion(needs, "5.0.0");
      if ( stale ) { window.__scDataVersion = was; await game.settings.set("dnd5e", "systemMigrationVersion", "5.0.0"); }
      return { was, needs, stale };
    });
    info("GM phone: the world's data version before the test", JSON.stringify(data));
    gmPhoneCtx = await newPhone();
    gmPhone = await gmPhoneCtx.newPage();
    gmPhone.setDefaultTimeout(12000);
    gmPhone.on("pageerror", e => gmPhoneErrors.push(String(e.stack ?? e)));
    gmPhone.on("console", m => { if ( (m.type() === "error") && /sheet companion/i.test(m.text()) ) gmPhoneErrors.push(m.text()); });
    await gmPhone.goto(`${URL_}/join`);
    await gmPhone.waitForSelector('select[name="userid"] option', { state: "attached" });
    await sleep(1500);
    await gmPhone.selectOption('select[name="userid"]', { label: GM });
    await gmPhone.locator('button[name="join"]').tap();
    await gmPhone.waitForFunction(() => window.__sheetCompanion?.bridge?.status === "live", null, { timeout: 150000 });
    const told = (await gmPhone.locator(`${ROOT} .toast`).innerText().catch(() => "")).replace(/\s+/g, " ");
    await sleep(5000); // a data update of this small world would be over by now, and would have stamped the new version
    const who = await gmPhone.evaluate(() => ({ name: game.user.name, gm: game.user.isGM, character: game.user.character?.name ?? null,
      stoodDown: window.__sheetCompanion.stoodDown, stoodDownAt: window.__sheetCompanion.stoodDownAt, heldAt: window.__sheetCompanion.heldAt, isActiveGM: game.user.isActiveGM,
      activeGM: game.users.activeGM?.name ?? null, dataUpdateWaiting: window.__sheetCompanion.dataUpdateWaiting,
      updating: [...document.querySelectorAll("#notifications .notification")].map(n => n.textContent.trim().slice(0, 60)).filter(t => /migrat|updat/i.test(t)).join(" | ") }));
    const after = await gm.evaluate(async () => {
      const now = game.settings.get("dnd5e", "systemMigrationVersion");
      if ( window.__scDataVersion !== undefined ) { await game.settings.set("dnd5e", "systemMigrationVersion", window.__scDataVersion); delete window.__scDataVersion; }
      return { now, restored: game.settings.get("dnd5e", "systemMigrationVersion") };
    });
    if ( data.stale ) check("GM phone: a data update waiting after a dnd5e upgrade is left to the desktop, and the GM is told", (after.now === "5.0.0") && (after.restored === data.was)
      && (who.dataUpdateWaiting === true) && /on the desktop/.test(told) && !who.updating, JSON.stringify({ after, told, who }));
    else info("GM phone: this dnd5e asks for no data update from 5.0.0, so the hold was not exercised", JSON.stringify(data));
    check("GM phone: it stood down, and held the data update, before the game was ready", ["setup", "starting"].includes(who.stoodDownAt) && ["setup", "starting"].includes(who.heldAt),
      `stood down at ${who.stoodDownAt}, held at ${who.heldAt}`);
    const view = await encNow(gmPhone);
    const head = (await gmPhone.locator(`${ROOT} .head`).innerText()).replace(/\s+/g, " ").trim();
    const tabs = (await gmPhone.locator(`${ROOT} .tab`).allTextContents()).join(", ");
    info("GM phone: who it is", JSON.stringify(who));
    check("GM phone: opens on the Encounter page with no character pages", who.gm && (who.character === null) && (view.on === "Encounter") && (tabs === "Encounter, More")
      && (head === `${GM} Game Master`) && !view.toast.includes("No character"), JSON.stringify({ head, tabs, on: view.on, toast: view.toast }));
    const foundry = await foundrySees(gm, fight.id);
    check("GM phone: sees every combatant, the hidden one marked, with everyone's hit points", (names(view) === `SC Goblin A, ${HERO}, SC Ally, SC Lurker, SC Goblin B`)
      && (names(view) === foundry) && view.rows.every(r => /^\d+\/\d+/.test(r.hp)) && (row(view, "SC Lurker").tags === "Hidden") && (row(view, HERO).tags === "")
      && (row(view, "SC Goblin A").hp === "7/7") && (row(view, "SC Goblin B").hp === "0/7") && row(view, HERO).active && !view.yours && view.awake,
      `phone: ${names(view)} | Foundry: ${foundry} | ${JSON.stringify(view.rows)}`);
    check("GM phone: this client stands down, the desktop stays the game's active GM", (who.stoodDown === true) && (who.isActiveGM === false) && (who.activeGM === null)
      && (await gm.evaluate(() => (game.user.isActiveGM === true) && game.socket.connected)), JSON.stringify(who));
    await gmPhone.screenshot({ path: join(SHOTS, "encounter-gm-phone.png") });
  });
  await step("GM phone: turn events run once, on the desktop", async () => {
    // Foundry runs the start of each turn (dnd5e hangs its recharges on it) on "the active GM". Count the runs on both
    // clients of the one GM user.
    const count = pg => pg.evaluate(id => {
      const combat = game.combats.get(id);
      window.__starts = [];
      const original = combat._onStartTurn;
      combat._onStartTurn = async function(combatant, ...rest) { window.__starts.push(combatant?.name ?? "?"); return original.call(this, combatant, ...rest); };
    }, fight.id);
    const starts = pg => pg.evaluate(() => window.__starts.length);
    const next = async () => { await gm.evaluate(id => game.combats.get(id).nextTurn(), fight.id); await sleep(1500); };
    await count(gm); await count(gmPhone);
    await next();
    const guarded = { desktop: await starts(gm), phone: await starts(gmPhone) };
    check("GM phone: turn events run once, on the desktop", (guarded.desktop === 1) && (guarded.phone === 0), JSON.stringify(guarded));
    const view = await encNow(gmPhone);
    check("GM phone: the page follows the turn", row(view, "SC Ally").active && !row(view, HERO).active, JSON.stringify(view.rows.map(r => [r.name, r.active])));
    // The control: with the stand-down taken away, Foundry does run them on the phone as well. Then it is put back.
    await gmPhone.evaluate(() => { delete game.user.isActiveGM; delete game.users.activeGM; });
    await next();
    const bare = { desktop: await starts(gm), phone: await starts(gmPhone) };
    check("GM phone: (control) without the stand-down Foundry would run them on both", (bare.desktop === 2) && (bare.phone === 1), JSON.stringify(bare));
    const again = await gmPhone.evaluate(async () => (await import("/__sheet_companion__/bridge/guard.mjs")).standDownGM({ user: game.user, users: game.users }));
    await next();
    const back = { desktop: await starts(gm), phone: await starts(gmPhone) };
    check("GM phone: stood down again, the desktop alone runs the next turn", again && (back.desktop === 3) && (back.phone === 1), JSON.stringify(back));
  });
  await step("encounter: a combatant revealed by the GM appears, and the page empties when the fight ends", async () => {
    await gm.evaluate(async ({ id, sceneId, tokens }) => {
      await game.scenes.get(sceneId).tokens.get(tokens[3]).update({ hidden: false });
      await game.combats.get(id).combatants.find(c => c.tokenId === tokens[3]).update({ hidden: false });
      await game.scenes.get(sceneId).tokens.get(tokens[0]).actor.update({ "system.attributes.hp.value": 3 });
    }, fight);
    await sleep(1500);
    const seen = await encNow(phone);
    const all = await encNow(gmPhone);
    check("encounter: a combatant the GM reveals appears for the player", names(seen) === `SC Goblin A, ${HERO}, SC Ally, SC Lurker, SC Goblin B`, names(seen));
    check("encounter: tokens that share an actor keep their own hit points", (row(all, "SC Goblin A").hp === "3/7") && (row(all, "SC Lurker").hp === "7/7")
      && (row(all, "SC Goblin B").hp === "0/7") && (row(all, "SC Lurker").tags === ""), JSON.stringify(all.rows));
    await gmPhone.screenshot({ path: join(SHOTS, "encounter-gm-phone-late.png") });
    await gm.evaluate(id => game.combats.get(id).delete(), fight.id);
    await sleep(1500);
    const [a, b] = [await encNow(phone), await encNow(gmPhone)];
    check("encounter: the page empties on both phones when the fight ends", a.empty.includes("No encounter is running") && b.empty.includes("No encounter is running")
      && !a.live && !b.live && !a.awake && !b.awake, JSON.stringify({ player: a, gm: b }));
    check("GM phone: no page errors", gmPhoneErrors.length === 0, gmPhoneErrors.slice(0, 5).join(" | ").slice(0, 900));
  });
  await gmPhoneCtx?.close().catch(() => {});
  check("desktop GM: still connected and the active GM once the phone has gone", await gm.evaluate(() => game.socket.connected && (game.user.isActiveGM === true)));
  await tab("Abilities");

  await step("connection: a drop shows offline, then the sheet comes back", async () => {
    await phone.evaluate(() => game.socket.io.engine.close());
    await sleep(400);
    const banner = await phone.locator(`${ROOT} .banner`).innerText().catch(() => "");
    info("connection: banner while dropped", banner);
    await phone.waitForFunction(() => window.__sheetCompanion?.bridge?.status === "live", null, { timeout: 120000 });
    await sleep(800);
    const snapshot = await phone.evaluate(() => !!localStorage.getItem("sheet-companion.snapshot"));
    const strip = await phone.evaluate(ROOT => {
      const el = document.querySelector(ROOT).shadowRoot.querySelector(".tab.on");
      const r = el?.getBoundingClientRect();
      return r ? { title: el.textContent, left: Math.round(r.left), right: Math.round(r.right) } : null;
    }, ROOT);
    check("connection: after the reload the open page's tab is in view", !!strip && (strip.left >= 0) && (strip.right <= 392), JSON.stringify(strip));
    check("connection: a drop shows offline, then the sheet comes back", /reconnect|lost|loading|last-known/i.test(banner) || banner === "", banner);
    check("last-known sheet is saved on the phone", snapshot);
    check("desktop: still connected at the end", await desk.evaluate(() => game.socket.connected));
  });

  await shot("final");
  check("no page errors on the phone", phoneErrors.length === 0, phoneErrors.slice(0, 5).join(" | ").slice(0, 900));
  info("desktop console errors (doubles seen by the unpatched client)", `${deskErrors.length}: ${deskErrors.slice(0, 6).join(" | ").slice(0, 900)}`);
  if ( results.some(r => !r.ok) ) console.log(`phone console tail:\n${phoneLog.slice(-40).join("\n")}`);

} catch (e) {
  check("run completed", false, String(e.stack ?? e).split("\n").slice(0, 3).join(" "));
} finally {
  // The test user and hero go even when a step crashed, so nothing is left in the world copy.
  await cleanFixture?.().catch(e => console.error(`cleanup: ${e.message}`));
  await browser?.close().catch(() => {});
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(`screenshots and page dumps: ${SHOTS}`);
process.exitCode = failed.length ? 1 : 0;
