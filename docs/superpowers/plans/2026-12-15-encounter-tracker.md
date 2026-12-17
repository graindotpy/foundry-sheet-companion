# Encounter tracker implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A view-only Encounter page that follows the game's active combat, for a player or a GM login.

**Architecture:** The bridge reads the active combat into JSON (`bridge.encounter`, event `encounter`), the model turns it into a page, the sheet draws it. A GM login on the phone stands down from GM duties.

**Tech Stack:** Plain ES modules in `web/`, one Kotlin activity, node:test, Playwright smoke and live tests.

**Spec:** `docs/superpowers/specs/2026-12-15-encounter-tracker-design.md`

## Global Constraints
- `web/` has no build step and no dependencies. `web/bridge/extract*.mjs` and `web/model/` touch no Foundry globals.
- The sheet talks to Foundry only through the bridge, with JSON. The bridge writes nothing for this feature.
- Version file goes to 0.3. README updated in the same PR.

## Review Focus
- A combat that is deleted, or whose last combatant leaves, while the page is open: back to "No encounter is running."
- Unlinked tokens (several goblins from one actor): each has its own HP and conditions.
- A combatant with no initiative yet: listed after those with one, shown as a dash.
- A GM login with no character: no character pages, no "no character" warning, no roll buttons in the header.
- Same GM user on two clients: turn events run on the desktop only.

### Task 1: Read the combat (pure)
**Files:** Create `web/bridge/extract-encounter.mjs`; Test `tests/encounter.test.mjs`.
**Interfaces:** Produces `pickCombat(combats: object[]) -> combat|null` and
`extractEncounter(combat, { isGM, observer, defeatedStatus }) -> { id, round, started, turn, combatants: [{ id, name, initiative: string, active, defeated, hidden, mine, hp: {value,max,temp}|null, conditions: string[] }] } | null`.
- [ ] Tests: visibility, HP permission, defeated by flag and by effect, decimals, no initiative, hidden for GM, `mine` only for a player owner, combat choice order, null in and out.
- [ ] Implement; `npm test`.

### Task 2: Bridge and GM stand-down
**Files:** Modify `web/bridge/live-bridge.mjs`, `foundry-env.mjs`, `guard.mjs`, `boot.mjs`, `snapshot-bridge.mjs`; Test `tests/bridge.test.mjs`.
**Interfaces:** Consumes Task 1. Produces `bridge.encounter`, event `{ type: "encounter", encounter }` (only when it changed), `env.getCombat()`, `env.isGM`, `env.encounterOptions`, `standDownGM({ user, users }) -> boolean`. `sheet.gm: boolean` and `sheet.userName` on the RawSheet. `env.getActor()` returns null for a GM with no chosen or assigned character.
- [ ] Tests: hooks refresh once per burst, no event when nothing changed, stand-down getters, other GM still designated.
- [ ] Implement; `npm test`.

### Task 3: Page, header and keep-awake
**Files:** Modify `web/model/sheet.mjs` (`buildPages(raw, encounter)`), `web/ui/pages.mjs`, `app.mjs`, `styles.css`, `host.mjs`, `preview.mjs`, `MainActivity.kt` (`keepAwake(on: Boolean)`); Test `tests/sheet.test.mjs`.
**Interfaces:** Page `{ id: "encounter", title: "Encounter", running, round, rows: [...] }`; `host.keepAwake(on)`.
- [ ] Tests: page placed before More; a GM with no character gets Encounter and More only.
- [ ] Implement, screenshots with `tools/shots.mjs`.

### Task 4: Smoke and live tests, docs
**Files:** Modify `tools/fake-game.mjs`, `tools/smoke.mjs`, `tools/shots.mjs`, `tests/live/run-live.mjs`, `README.md`, `CLAUDE.md`, `android/version.txt`.
- [ ] Smoke: page appears, follows a turn change, "Your turn", ends with the combat.
- [ ] Live: player view (hidden combatant absent, HP only for own), turn change, defeat, end of combat; a phone-sized page logged in as the same GM user as the GM page: opens on Encounter, sees everything, and `_onStartTurn` runs once (on the desktop) per turn.
