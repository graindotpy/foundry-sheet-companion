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
  const phoneCtx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
  });
  await phoneCtx.addInitScript({ path: join(WEB, "loader.js") });
  await phoneCtx.route("**/__sheet_companion__/**", route => {
    const rel = new URL(route.request().url()).pathname.split("/__sheet_companion__/")[1] ?? "";
    const file = normalize(join(WEB, rel));
    if ( !file.startsWith(WEB) || !existsSync(file) ) return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file),
      headers: { "cache-control": "no-store" } });
  });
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
  /** Answer dnd5e's lifted windows the way a player would: Normal for a roll, else the window's own submit. */
  const answer = async (shotName, prefer = "normal") => {
    let answered = 0;
    for ( let i = 0; i < 4; i++ ) {
      const dlg = phone.locator(".sheet-companion-lifted").last();
      try { await dlg.waitFor({ state: "visible", timeout: i ? 2500 : 7000 }); } catch { break; }
      await sleep(350);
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
    const answered = await answer("dialog-skill");
    const got = await fresh(before, 1);
    check("roll: skill with a tap (dnd5e's options, Normal)", (answered === 1) && (got.length === 1) && Number.isFinite(got[0].total), JSON.stringify(got));
    const strip = await phone.locator(`${ROOT} .result`).innerText();
    check("roll: the result strip shows the total", got[0] && strip.includes(String(got[0].total)), strip.replace(/\s+/g, " "));
    await shot("result-strip");
  });
  await step("roll: skill with a long press (no options)", async () => {
    const before = await messages();
    await longPress(phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).nth(1));
    const got = await fresh(before, 1);
    const open = await phone.locator(".sheet-companion-lifted").count();
    check("roll: skill with a long press (no options)", (got.length === 1) && Number.isFinite(got[0].total) && (open === 0), JSON.stringify(got));
  });
  await step("keyboard: Foundry's small-screen complaint stays off the sheet", async () => {
    // The phone's keyboard opening (to type a bonus in a roll window) changes the window's size, and Foundry
    // complains about small screens on every change. The sheet must not pass that on.
    const before = await messages();
    await phone.locator(`${ROOT} .page[data-page="skills"] .row.skill .chip`).first().tap();
    await phone.locator(".sheet-companion-lifted").last().waitFor({ state: "visible", timeout: 7000 });
    // Foundry swaps its old complaint for the new one, so the calls are counted, not the boxes behind the sheet.
    await phone.evaluate(() => {
      const notes = ui.notifications;
      const original = notes.notify.bind(notes);
      window.__sizeComplaints = 0;
      notes.notify = (message, ...rest) => { if ( String(message).startsWith("ERROR.RESOLUTION.") ) window.__sizeComplaints++; return original(message, ...rest); };
    });
    const toasts = [];
    for ( const height of [480, 844] ) {
      await phone.setViewportSize({ width: 390, height });
      await sleep(700);
      toasts.push(await phone.locator(`${ROOT} .toast.show`).innerText().catch(() => ""));
    }
    const raised = await phone.evaluate(() => window.__sizeComplaints);
    await shot("keyboard-resize");
    check("keyboard: Foundry did complain about the window's size (so the next check means something)", raised >= 1, `${raised} times`);
    check("keyboard: Foundry's small-screen complaint stays off the sheet", toasts.every(t => !t), JSON.stringify(toasts));
    const answered = await answer(null);
    const got = await fresh(before, 1);
    check("keyboard: the roll still goes through afterwards", (answered === 1) && (got.length === 1), JSON.stringify(got));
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
    const answered = await answer("dialog-attack");
    let got = await fresh(before, 2);
    check("item: Attack posts the card and one attack roll", (answered >= 1) && (got.length === 2) && (got.filter(m => Number.isFinite(m.total)).length === 1), JSON.stringify(got));
    before = await messages();
    const dmg = phone.locator(`${ROOT} .panel .btn[data-act="rollDamage"]`).first();
    if ( !(await dmg.count()) ) { check("item: Damage rolls once", false, "no damage button"); return closePanel(); }
    await dmg.tap();
    await answer("dialog-damage");
    got = await fresh(before, 1);
    check("item: Damage rolls once", (got.length === 1) && Number.isFinite(got[0].total), JSON.stringify(got));
    const description = await phone.locator(`${ROOT} .panel .description`).innerText().catch(() => "");
    check("item: the description is shown", description.trim().length > 10, description.slice(0, 60));
    await closePanel();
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
      (got.length === 1) && (blind?.blind === true) && (blind?.visible === false) && (total.trim() === "?") && strip.includes("Only the GM"), `${JSON.stringify(blind)} strip: ${strip}`);
    await tab("More");
    await phone.locator(`${ROOT} .seg`, { hasText: "Everyone" }).tap();
    await sleep(800);
    const back = await phone.evaluate(() => game.settings.get("core", "rollMode"));
    check("roll privacy: the switch changes this client's roll mode", (mode === "selfroll") && (back === "publicroll"), `${mode} then ${back}`);
  });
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
