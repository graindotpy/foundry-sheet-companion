# Notes for Claude

- This is Sheet Companion: an Android app (APK) that shows Adam's dnd5e character from someone else's Foundry game and rolls from it. Nothing is ever installed on the Foundry server. Design: https://claude.ai/artifact/BEdHwqrBC6eaGK8qFS1cc5. Plan: `docs/superpowers/plans/`.
- `web/` is plain ES modules and CSS with no build step and no dependencies. The Android shell (and the live test) serve it to the Foundry page at `/__sheet_companion__/` on the game's own origin.
- The sheet (`web/ui`) talks to Foundry only through the bridge interface (`bridge.sheet`, `bridge.subscribe`, `bridge.act`) and only with JSON data. Keep it that way: the hidden client may move off the phone later.
- Every roll goes through dnd5e's own functions (`web/bridge/actions.mjs`). Never build a formula or a chat message here.
- The roll box is dnd5e's own roll window, mirrored: `web/bridge/dialogs.mjs` keeps the window off-screen, `web/bridge/prompts.mjs` reads it into JSON and fills and presses it, `web/model/prompt.mjs` and `web/ui/prompt.mjs` draw it. The formula shown is always the one dnd5e wrote in its window. Other dnd5e windows (casting, rests) are lifted over the sheet as they are.
- The bridge writes only the user's own character, and reads only that character and the running encounter. It writes no world settings.
- The Encounter page is view only. `web/bridge/extract-encounter.mjs` reads the combat by the rules of Foundry's own tracker (`combatant.visible`, hit points for observers and up); keep it to those rules so the phone never shows more than Foundry would.
- A GM login on the phone is a second screen, never the game's GM: `standDownGM` in `web/bridge/guard.mjs` makes this client not the active GM, so turn events and other GM-only duties run once, on the desktop. Don't add anything that acts as the GM.
- `web/bridge/extract.mjs`, `web/bridge/extract-encounter.mjs` and `web/model/` must not touch Foundry globals, so `npm test` covers them without Foundry.
- `README.md` holds install, update and development notes. Update it when something a user would notice changes.
- Releases: a merge to `main` builds and publishes a signed APK. Bump `android/version.txt` (MAJOR.MINOR) for a notable feature; the patch number is the workflow run number.
