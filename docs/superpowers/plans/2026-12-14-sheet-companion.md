# Sheet Companion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Android APK that shows Adam's dnd5e character from someone else's Foundry game and rolls from it, with nothing installed on the Foundry server.

**Architecture:** A thin Kotlin shell holds two web views. The game web view loads the real Foundry client (canvas off) and the shell serves this repo's `web/` folder to it at `/__sheet_companion__/` on the game's own origin, so plain ES modules load with no bundler. Inside the page a *bridge* reads the character and calls dnd5e's own roll functions, and a phone *sheet* (shadow DOM overlay) draws from the bridge's JSON. The local web view shows setup, errors and the last-known sheet from the same UI code.

**Tech Stack:** Plain ES modules and CSS (no framework, no npm dependencies), `node --test`, Playwright (live test on Adam-PC only), Kotlin + AndroidX WebKit, Gradle, GitHub Actions.

**Spec:** https://claude.ai/artifact/BEdHwqrBC6eaGK8qFS1cc5 (Claude Doc "Foundry sheet companion app: design", approved by Adam 2026-12-14, swipeable pages added the same day).

## Global Constraints

- Nothing is installed, changed or approved on the Foundry server. No world settings are written.
- The bridge reads and writes only the user's own character and its items, and creates only the chat messages dnd5e creates for a roll.
- Every roll goes through dnd5e's own functions. No formula or chat message is built by this code.
- Target Foundry 13 + dnd5e 5.x, tested on 13.351 + 5.3.3. Outside that range: one warning line, still try.
- The password is typed into Foundry's own join page and never stored by the app.
- The app disconnects 120 s after going to the background.
- UI talks to Foundry only through the bridge interface, with JSON-serialisable data (so the client can move to Zima later).
- `web/` has no build step and no dependencies. Everything a user sees fits a 360 px wide screen.
- Pages, in order: Abilities, Skills, Actions, Spells (omitted with no spells), Inventory, Features, More. Swipe between them.

## Review Focus

1. A character field is missing or shaped differently (older dnd5e, a module's item type): the sheet still draws, that row is left out. Test: `extract` and `buildPages` on an empty and a partial actor (Task 2, 3).
2. An action is tapped while offline or while another is running: nothing is sent, a toast says why. Test: `LiveBridge.act` when status is not `live` (Task 4).
3. The join page has the user greyed out, or has a different layout: the option is enabled if found, the page is otherwise left usable. Live check (Task 7).
4. A GM module opens its own window at load: it stays hidden; only windows opened during a bridge action are lifted. Live check with a window opened outside an action (Task 7).
5. Same user on two clients: one concentration prompt, not two, for HP lowered from the phone and from the desktop. Live check (Task 7).

---

## File map

| Path | Responsibility |
| --- | --- |
| `web/loader.js` | Classic script run at document start: canvas off, viewport, adds the module entry. |
| `web/main.mjs` | Entry in the Foundry page: join page or game boot. |
| `web/host.mjs` | `getHost()`: the Android bridge object, or a browser fallback on `localStorage`. |
| `web/model/format.mjs` | Pure text helpers (`signed`, `ordinal`, `plural`). |
| `web/model/sheet.mjs` | `buildPages(raw)`: RawSheet to the page view model. Pure. |
| `web/model/rolls.mjs` | `summariseMessage(plain)`: a chat message to a RollResult. Pure. |
| `web/bridge/extract.mjs` | `extractSheet(actor, env)`: live dnd5e documents to RawSheet. Duck-typed, no globals. |
| `web/bridge/actions.mjs` | `createActions(env)`: action name to dnd5e call. |
| `web/bridge/live-bridge.mjs` | `LiveBridge`: hooks, debounce, subscribers, `act`. |
| `web/bridge/snapshot-bridge.mjs` | `SnapshotBridge`: read-only bridge over saved JSON. |
| `web/bridge/guard.mjs` | Same-user double-fire guard for the phone client. |
| `web/bridge/dialogs.mjs` | Lifts dnd5e windows opened during an action as a bottom panel. |
| `web/bridge/join.mjs` | Join page: enable the greyed-out user, phone CSS. |
| `web/ui/*.mjs` (`app`, `pages`, `panels`, `pager`, `dom`), `web/ui/styles.css` | The sheet. `mount(rootEl, bridge, host, opts)`. |
| `web/local.html`, `web/local.mjs` | Local web view: game address, last-known sheet, errors. Also the dev preview. |
| `tests/*.test.mjs`, `tests/fixtures/` | Unit tests. |
| `tests/live/run-live.mjs` | Live test on an fk-live instance (Adam-PC). |
| `android/` | Kotlin shell and Gradle build. |
| `.github/workflows/ci.yml`, `release.yml` | Tests and APK builds. |

## Interfaces (shared by all tasks)

```js
// Bridge (LiveBridge and SnapshotBridge)
bridge.status            // "loading" | "live" | "offline" | "snapshot"
bridge.sheet             // RawSheet | null
bridge.subscribe(fn)     // fn({type:"sheet"|"status"|"roll"|"toast", ...}) -> unsubscribe()
bridge.act(name, args)   // Promise<{ok:true, data?} | {ok:false, error:string}>

// Actions
rollAbility{ability,fast} rollSave{ability,fast} rollSkill{skill,fast} rollTool{tool,fast}
rollInitiative{fast} rollDeathSave{fast} rollHitDie{denomination}
useItem{itemId,activityId?} rollAttack{itemId,activityId,fast} rollDamage{itemId,activityId,fast}
describeItem{itemId} -> data:{html}
applyHp{mode:"damage"|"heal"|"set"|"temp",amount} setSlots{key,value} setItemUses{itemId,value}
setItemQuantity{itemId,quantity} setEquipped{itemId,equipped} toggleInspiration{}
shortRest{} longRest{} setRollMode{mode} disconnect{} reconnect{}

// Host (Android @JavascriptInterface "SheetCompanionHost", strings only)
getSnapshot() saveSnapshot(json) getServerUrl() setServerUrl(url) gameState(state) // "join"|"loading"|"live"|"error"
log(line) getLog() copyText(text) openExternal(url) getAppVersion() getUpdateUrl() reload() disconnect()
```

`RawSheet` and the page view model are defined by `tests/fixtures/raw-sheet.json` and the tests in Tasks 2 and 3.

---

### Task 1: Scaffold

**Files:** `package.json`, `.gitignore`, `CLAUDE.md`, `README.md`, `.github/workflows/ci.yml`

- [ ] `package.json`: `"type":"module"`, scripts `test` = `node --test tests/*.test.mjs`, `live` = `node tests/live/run-live.mjs`, `preview` = `node tools/preview.mjs`.
- [ ] `ci.yml`: Node 22, `npm test`, `node --check` on every `web/**/*.mjs` and `web/loader.js`.
- [ ] Commit.

### Task 2: Model (pure)

**Files:** `web/model/format.mjs`, `web/model/sheet.mjs`, `web/model/rolls.mjs`, `tests/format.test.mjs`, `tests/sheet.test.mjs`, `tests/rolls.test.mjs`, `tests/fixtures/raw-sheet.json`

**Produces:** `signed(n)`, `buildPages(raw) -> {header, pages:[{id,title,sections}]}`, `summariseMessage(msg) -> {id,label,total,formula,dice,kind}|null`.

- [ ] Tests first: `signed(3)==="+3"`, `signed(-1)==="−1"` is not used (plain hyphen `-1`), `signed(0)==="+0"`; `buildPages` on the fixture gives pages `abilities, skills, actions, spells, inventory, features, more` in that order; with `items` holding no spells and no slots the `spells` page is absent; actions are grouped `action, bonus, reaction, other`; spells are grouped by level with cantrips first and only prepared, always-prepared, at-will, innate, pact and cantrip spells listed; `buildPages({})` returns a header and the `more` page without throwing.
- [ ] Implement, run `npm test`, commit.

### Task 3: Extract

**Files:** `web/bridge/extract.mjs`, `tests/extract.test.mjs`

**Produces:** `extractSheet(actor, env) -> RawSheet` where `env = {config /* CONFIG.DND5E */, rollMode, versions:{foundry,system}, modules:[ids]}`.

- [ ] Tests with hand-made fake actors (plain objects, `items` as an array with `.map`): a full one equals the fixture's key fields; `{}` gives a RawSheet with empty lists and no throw; an item whose `system.activities` is missing still appears.
- [ ] Implement with optional chaining throughout. Field sources are dnd5e 5.3.3 derived data: `system.abilities[k].{value,mod,save.value,proficient}`, `system.skills[k].{total,passive,value,ability}`, `system.tools`, `system.attributes.{hp,ac.value,init.total,prof,hd,death,inspiration,exhaustion,movement,spell.{dc,attack},concentration}`, `system.spells`, `item.system.{uses,quantity,equipped,attuned,level,prepared,method,activities}`, `item.labels`, `activity.{type,name,activation.type,labels}`.
- [ ] Commit.

### Task 4: Bridge and actions

**Files:** `web/bridge/live-bridge.mjs`, `web/bridge/actions.mjs`, `web/bridge/snapshot-bridge.mjs`, `web/bridge/guard.mjs`, `web/host.mjs`, `tests/bridge.test.mjs`

- [ ] Tests with a fake `env` (fake `Hooks`, fake actor): `act` when status is `offline` resolves `{ok:false,error}` and calls nothing; a second identical `act` call while the first is pending is dropped (a double tap rolls once); an action that throws resolves `{ok:false}` and emits a `toast`; a hook burst of 5 updates emits one `sheet` event (50 ms debounce); `applyHp{mode:"damage",amount:5}` calls `actor.applyDamage` with `concentrationCheck:false` in the update options and then `challengeConcentration` once when the actor is concentrating; `SnapshotBridge.act` always resolves `{ok:false}`.
- [ ] Implement. `fast:true` passes `{configure:false}` as the dialog argument. Spell templates: `useItem` passes `create:{measuredTemplate:false}`. With `midi-qol` or `ready-set-roll-5e` active, RawSheet `automation` is true and the UI hides Attack and Damage.
- [ ] `guard.mjs`: wraps the socket so a `modifyDocument` broadcast that carries this user's own id but was not requested by this client is attributed to another user on this client, which stops dnd5e's "my own change" automation running a second time here. Enabled only when the live test proves it (Task 7).
- [ ] Commit.

### Task 5: Sheet UI

**Files:** `web/ui/**`, `web/local.html`, `web/local.mjs`, `tools/preview.mjs`, `tests/ui.test.mjs` (pager maths only)

- [ ] `mount(rootEl, bridge, host)` attaches a shadow root, renders header, page strip, pager (CSS scroll snap), result strip and bottom panels from `buildPages(bridge.sheet)`, and re-renders on `sheet` events keeping scroll and page.
- [ ] `tools/preview.mjs`: a static server for `web/` plus the fixture, so the sheet can be screenshotted with Playwright at 390x844 without Foundry.
- [ ] Screenshot each page, check by eye, commit.

### Task 6: Loader, join page, dialogs

**Files:** `web/loader.js`, `web/main.mjs`, `web/bridge/join.mjs`, `web/bridge/dialogs.mjs`

- [ ] Loader sets `core.noCanvas` for this client before Foundry boots, ensures a phone viewport, and adds `main.mjs`.
- [ ] `main.mjs`: on `/join` run `join.mjs` and report `gameState("join")`; on `/game` show a loading cover, wait for `game.ready`, start `LiveBridge`, mount the sheet, report `gameState("live")`; anything else reports `gameState("error")` and leaves the page visible.
- [ ] `dialogs.mjs`: while an action runs, windows that Foundry renders are tagged and shown as a bottom panel above the sheet; all other Foundry UI stays covered.
- [ ] Commit.

### Task 7: Live test

**Files:** `tests/live/run-live.mjs`

- [ ] Shape copied from `foundry-condition-labels/tests/live/run-live.mjs` (instance `sc1`, lock, `fk-live` start and stop, `check()` helper, `N/N checks passed`).
- [ ] GM context creates user "SC Player" (role 1, with a password) and imports a spellcasting hero from `dnd5e.heroes` as "SC Hero", assigned to that user. Removes both at the end.
- [ ] Phone context (390x844, mobile, touch): `addInitScript(loader)`, `route("**/__sheet_companion__/**")` serving `web/`. Desktop context: same user, no injection.
- [ ] Checks: join works with the user greyed out; no canvas; sheet shows name, HP, AC; each roll kind adds one chat message by the user with a total; HP change from the phone shows on the desktop and back; slot and uses edits sync; short rest via the lifted dialog; a window opened outside an action stays covered; concentration prompt count is 1 for HP lowered from the phone and from the desktop; socket drop then reconnect; no page errors on the phone. Saves `extractSheet` output to `SHOTS/raw-sheet.json` and screenshots of every page.
- [ ] Run on Adam-PC (needs Adam's ask), fix on the branch, re-run only what failed.

### Task 8: Android shell and releases

**Files:** `android/**`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`

- [ ] One activity, two web views. Game view: JavaScript, DOM storage, cookies kept, `addDocumentStartJavaScript(loader)`, `shouldInterceptRequest` serving `assets/web/` under `/__sheet_companion__/`, cleartext allowed (self-hosted servers are often plain http). Local view: `local.html` from assets.
- [ ] State: no address -> local setup; start -> local shows last-known sheet while the game loads; `gameState("join")` or `("live")` -> game view on top; main-frame error -> local error with retry.
- [ ] Background for 120 s -> game view loads `about:blank`; return -> reload. Back button closes an open panel first.
- [ ] Update check against the latest GitHub release; link opens in the browser.
- [ ] CI: build a debug APK on pull requests. Release: on push to `main`, version `MAJOR.MINOR.<run number>` from `android/version.txt`, signed with the keystore from secrets `SIGNING_KEYSTORE_B64`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`, published as a release with `sheet-companion.apk`.
- [ ] README: install, update, how it works, development, testing.
