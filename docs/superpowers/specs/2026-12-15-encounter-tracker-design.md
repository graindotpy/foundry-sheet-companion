# Encounter tracker: design

Approved by Adam on 2026-12-15 (he chose "Same GM login as my desktop" on the design card).

## Why
Adam wants to see the running combat on the phone, on its own screen. He will also use it while DMing, with the
phone on the table as the initiative tracker, logged in as the same GM user as his desktop.

## What the player sees
- A new **Encounter** page in the swipe strip, just before More. A GM login with no character opens on it and has
  no character pages.
- No combat: "No encounter is running."
- A combat: the round (or "Not started"), then every combatant the login may see, in initiative order: initiative,
  name, conditions, hit points with a bar where allowed. The current turn is marked and kept in view. Defeated
  combatants are struck out. A GM sees hidden combatants, marked "Hidden". A player's own combatant is marked "You".
- It follows the game live. A player gets a "Your turn" message when their combatant's turn starts.
- The screen stays awake while the Encounter page is open and a combat is running.
- View only. No next-turn or HP buttons in this version.

## Rules it copies from Foundry's own tracker (13.351)
- Skip a combatant unless `combatant.visible`. HP only when `combatant.permission >= OBSERVER`.
- Name is `combatant.name`. Defeated is `combatant.isDefeated` or a temporary effect with the defeated status.
- Conditions are the names of `actor.temporaryEffects`.
- The encounter shown is the active one: the active scene's first, then one with no scene, then any active one.

## Goals, non-goals, anti-goals
- Goal: works for a player on someone else's server with nothing installed there, and for Adam as GM on his own.
- Non-goal: running the combat from the phone (next turn, HP, initiative for others).
- Anti-goal: the phone changing the game. With the same GM user on desktop and phone, Foundry and dnd5e would run
  their GM-only duties on both (start-of-turn recharges, combatant enter and exit, region behaviours). The phone
  must run none of them.

## Approaches for the GM case
1. **The phone stands down (chosen).** On the phone, a GM login never counts as the active GM: `game.user.isActiveGM`
   is false and `game.users.activeGM` is never this user. No setup for Adam; the phone is a display. Cost: if the
   phone is the only GM client connected, nobody runs the GM duties. The README says so.
2. A separate user for the phone. No code, but a second login to keep, and against the app's one-user idea.
3. Player logins only. Leaves the DM use out.

## Left to the builder
Layout details, the wording of empty states, how the tab shows that a combat is running.
