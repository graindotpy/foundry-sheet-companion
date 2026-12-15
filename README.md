# Sheet Companion

An Android app that shows your D&D 5e character from a Foundry VTT game on your phone and rolls from it. Nothing is
installed on the Foundry server: the GM doesn't add a module, change a setting or approve anything. You stay one
Foundry user, logged in on the desktop and the phone at the same time.

Built for Foundry 13 with the dnd5e system 5.x, Foundry's own login (user list and password), and games without
roll automation modules.

## Install

1. On the phone, open the [latest release](https://github.com/graindotpy/foundry-sheet-companion/releases/latest)
   and download `sheet-companion.apk`.
2. Open the file. Android asks once to allow installs from your browser; allow it, then install.
3. Open Sheet Companion, type the address you use for the game in a browser, and log in as you do on the desktop.

If the address asks for a username and password of its own before it shows the game (a web server guarding it,
not Foundry), the app asks for them the way a browser does. Leave "Remember on this phone" ticked and it asks only
once; changing the game address forgets them. Your Foundry password is never kept.

Needs Android 8 or newer with an up-to-date Android System WebView (Foundry 13 wants Chrome 132 or newer).

## Using it

- Swipe between pages: Abilities, Skills, Actions, Spells, Inventory, Features, Encounter and More.
- Tap a brass chip to roll. The roll box comes up from the bottom with dnd5e's own choices for that roll:
  the formula, a situational bonus (the formula follows as you type), attack mode or damage type where the
  roll has one, who sees it, and Advantage, Normal or Disadvantage (Critical Hit or Normal for damage).
  Cancel calls the roll off. Press and hold a chip to roll straight away with no box.
- The result goes up on a card at the top of the screen. Rolled from an item's box (to hit, then damage), the
  results stay there together until you close the box. Otherwise the card stays until you tap it, roll again
  or move to another page. Rolls you make at the desktop don't raise the card.
- Tap an item or spell for its buttons (use, attack, damage) and description. Using a spell spends the slot,
  exactly as on the desktop sheet.
- Tap the hit points to damage, heal or set temporary hit points.
- Encounter shows the fight that is running in the game: the round, everyone in initiative order, whose turn
  it is, who is defeated, and conditions. It shows what Foundry's own combat tracker would show you, so hit
  points appear only for combatants you may see them for, and a combatant the GM has hidden isn't listed.
  It follows the game by itself, tells you when your turn comes up, and keeps the screen on while that page is
  open. A dot on the tab means a fight is under way. It is for looking, not for running the fight.
- More has short and long rest, who sees your rolls, and the connection.
- Rolls land in the game's chat like any other roll of yours. The strip at the bottom shows your last result;
  tap it for the last ten.
- A roll set to "GM only" shows as "?": the GM sees the result, you don't, the same as in Foundry.
- Your user is greyed out on Foundry's join page while it is connected elsewhere. The app makes it selectable
  again on the phone. If you open the desktop second and find yourself greyed out there, tap More, Disconnect
  on the phone, log in on the desktop, then reconnect the phone.
- The app lets go of the game a few seconds after it leaves the screen (Android would freeze it anyway) and
  reconnects when you come back. While it loads you see the last sheet it knew, marked as not live.

## As a second screen when you run the game

Log in on the phone as the same GM user you use on the desktop. A GM login has no character, so the app opens
on the Encounter page, with every combatant, hidden ones marked, and everyone's hit points.

The phone is a display only. Foundry gives some jobs to "the active GM" (starting and ending each turn, on
which dnd5e recharges abilities, for one), and it would hand them to both of your screens. The app tells its
own copy of Foundry that it is not the active GM, so those jobs run once, on your desktop. Keep the desktop
logged in while you run the game: with only the phone connected, nobody does them.

The same goes for the update dnd5e makes to a world's data after a system upgrade, which it would otherwise
start on whichever GM screen opens the game first. The phone never starts it. If one is waiting, the app says
so: open the game on the desktop once and let it finish.

## Updating

The app checks this repository's latest release when it starts. When there is a newer one, More shows
"Download the new version". Download and open the file; it installs over the old one and keeps your game address.

## How it works

The app is a thin shell around two web views.

- The **game view** loads the real Foundry game and logs in as you. Before Foundry's own scripts run, the app
  adds `web/loader.js`, which turns on Foundry's "Disable Game Canvas" setting for this client, mutes its sound,
  and loads the sheet from the app's own files. The app serves those files at `/__sheet_companion__/` on the
  game's address, so they run inside the game page with no server changes.
- The **bridge** (`web/bridge`) reads your character from the running game and turns it into plain data. Every
  roll calls dnd5e's own functions, so modifiers, chat cards and resource use are the system's, not a copy.
  The roll box is dnd5e's own roll window at one remove: dnd5e opens its window as always, the bridge keeps it
  out of sight, reads its choices into plain data for the sheet to draw, and fills it in and presses its
  button when you answer. Casting and rest windows are still shown as dnd5e draws them, over the sheet.
- The **sheet** (`web/ui`) draws that data and talks to the bridge only through `bridge.sheet`,
  `bridge.subscribe` and `bridge.act`.
- The **local view** shows the address form, the last-known sheet and connection errors before the game is up.

Two clients as one user would make dnd5e's "my own change" automation run twice (a second concentration
prompt, for example). The phone relabels its copy of those messages so the automation runs once. For a player
that covers changes to characters; for a GM login it covers every change made at the desktop.

The Encounter page reads the running combat by the same rules as Foundry's combat tracker (what is listed,
whose hit points show). It changes nothing in the game.

What the app keeps on the phone: the game address, the web view's login cookie, and the last-known sheet. It
never stores your password, never writes anything but your own character, reads only that character and the
running encounter, and writes no world settings.

Not supported yet: hosts that log you in on another site first (The Forge, single sign-on), other game systems,
and roll automation modules such as Midi-QOL beyond a single Use button.

## Development

```
web/            the sheet and the bridge: plain ES modules and CSS, no build step, no dependencies
android/        the Kotlin shell (one activity); packs web/ into the APK
tests/          unit tests (node --test) and the live test
tools/          check, preview, smoke test and screenshots
docs/           the plan
```

- `npm test` runs the unit tests (Node 22, nothing to install).
- `npm run check` parses every script.
- `npm run preview` serves the sheet on a canned character at http://127.0.0.1:8123/local.html?preview=1.
- `node tools/smoke.mjs` runs the whole web half against a pretend game page in headless Chromium (needs
  Playwright): loader, join page, boot, a roll through the roll box, the result card, a game window, hit
  points, the saved sheet.
- `node tests/live/run-live.mjs sc1` runs the live test against a private Foundry instance made with
  FoundryKeeper's `fk-live` tool: a real player logged in on a desktop page and a phone-sized page at once.
- `cd android && ./gradlew assembleDebug` builds a debug APK (JDK 17 or newer and the Android SDK). CI builds the
  same on every pull request and keeps it with the run as the `sheet-companion-debug` artifact. A debug build has
  its own id and name ("Sheet Companion test"), so it installs beside the released app. Each CI run signs it with
  a new throwaway key, so uninstall one test build before installing another.
- Web view debugging is on: with USB debugging enabled, `chrome://inspect` on a computer shows both views.

## Releases

Every merge to `main` runs `.github/workflows/release.yml`: it tests, builds `sheet-companion.apk`, signs it and
publishes a GitHub release. The version is MAJOR.MINOR from `android/version.txt` plus the workflow's run number.
Raise MAJOR.MINOR by hand for a notable feature.

The app is signed with the key in the repository secret `SIGNING_KEYSTORE_B64`. Android only installs an update
over an app signed with the same key, so create it once and keep a copy somewhere safe:

```
keytool -genkeypair -keystore sheet-companion.p12 -storetype PKCS12 -storepass sheet-companion \
  -alias sheet-companion -keyalg RSA -keysize 2048 -validity 20000 -dname "CN=Sheet Companion"
base64 -w0 sheet-companion.p12
```

Paste the base64 text as the secret's value (repository Settings, Secrets and variables, Actions). The file is
the secret; its password only opens it. Never commit the file.
