/**
 * Two clients, one user. dnd5e runs some automation "when I changed my own character" (the concentration prompt,
 * the bloodied marker, encumbrance). With the desktop and the phone both connected as the same user, a change made
 * on the desktop would trigger that automation on the phone as well, and so twice.
 *
 * The phone therefore stands down: a change that arrives as a broadcast (so it was made by another client) but
 * carries this user's own id is handed to Foundry on this client as if another user had made it. Foundry still
 * applies the change here; only the "my own change" automation is skipped, because the desktop already ran it.
 * Nothing is sent to the server and nothing changes for any other client.
 */
const TYPES = new Set(["Actor", "ActorDelta", "Item", "ActiveEffect"]);

/** Pick another user to attribute a foreign same-user change to: an active GM if there is one. */
export function standIn(users, userId) {
  const others = users.filter(u => u.id !== userId);
  return (others.find(u => u.isGM && u.active) ?? others.find(u => u.isGM) ?? others[0])?.id ?? null;
}

/**
 * The broadcast as this client should see it. Pure.
 * @param {boolean} [every]  Relabel a change to any kind of document, not only a character's. For a GM login, which
 *   is a display only: the GM changes everything in a fight from the desktop (tokens that are not linked to an
 *   actor, combatants, the scene), and dnd5e and Foundry hang "my own change" work on all of those.
 */
export function relabel(response, userId, standInId, every = false) {
  if ( !response || (response.userId !== userId) || !standInId || !(every || TYPES.has(response.type)) ) return response;
  return { ...response, userId: standInId };
}

/**
 * Wrap the listeners Foundry registered for document broadcasts.
 * @param {object} options
 * @param {boolean} [options.every]  See relabel.
 * @returns {boolean} Whether the guard is in place.
 */
export function installGuard({ socket, getUsers, userId, every = false }) {
  try {
    const listeners = socket.listeners("modifyDocument");
    if ( !listeners.length ) return false;
    socket.off("modifyDocument");
    for ( const fn of listeners ) {
      socket.on("modifyDocument", (response, ...rest) => fn(relabel(response, userId, standIn(getUsers(), userId), every), ...rest));
    }
    return true;
  } catch (err) {
    console.error("Sheet Companion | could not install the same-user guard", err);
    return false;
  }
}

/**
 * A GM login on the phone is a second screen, never the game's GM. Foundry hands its GM-only duties (the start and
 * end of each turn and round, on which dnd5e hangs its recharges; combatants entering and leaving; region
 * behaviours) to "the active GM", and it picks that by user, not by connection: with the same GM user on the desktop
 * and the phone, both clients would run them. So on this client the user is never the active GM. The desktop (or
 * another GM) carries the duties; if the phone is the only GM client connected, nobody does.
 * Nothing is sent to the server and nothing changes for any other client.
 * @returns {boolean} Whether this client stood down (false for a player, who has no such duties).
 */
export function standDownGM({ user, users }) {
  if ( !user?.isGM ) return false;
  try {
    const other = u => !!u && (u !== user) && u.active && u.isGM;
    Object.defineProperty(user, "isActiveGM", { configurable: true, get: () => false });
    Object.defineProperty(users, "activeGM", { configurable: true,
      get: () => (typeof users.getDesignatedUser === "function" ? users.getDesignatedUser(other) : [...users].find(other)) ?? null });
    return true;
  } catch (err) {
    console.error("Sheet Companion | could not stand down as GM", err);
    return false;
  }
}

/** Whether dotted version `a` is newer than `b` ("5.3.0" against "5.0.0"). */
function newer(a, b) {
  const [x, y] = [a, b].map(v => String(v ?? "").split(".").map(n => parseInt(n, 10) || 0));
  for ( let i = 0; i < Math.max(x.length, y.length); i++ ) {
    if ( (x[i] ?? 0) !== (y[i] ?? 0) ) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/**
 * After a dnd5e update, the first GM client to open the world rewrites every actor, item and scene in it (dnd5e's
 * "ready" hook: any GM will do, not only the active one). A phone must never be that client: it is a display, and
 * Android may freeze it halfway. dnd5e decides by comparing the version the world's data was last brought up to with
 * `needsMigrationVersion` from its own manifest, so on this client that comparison is made to come out "up to
 * date". Only this client's copy of those two values changes: nothing is written, and the desktop still does the
 * work the next time it opens the world. Must run before the game is ready.
 * @returns {boolean} Whether the world was waiting for that work after an upgrade (so the GM can be told to open the
 *   desktop). A world that was never stamped with a version is held back too, but nothing is said about it.
 */
export function leaveMigration({ user, system, world, settings }) {
  if ( !user?.isGM || (system?.id !== "dnd5e") ) return false;
  try {
    let done = "";
    try { done = settings.get("dnd5e", "systemMigrationVersion") || ""; } catch { /* not registered in this version */ }
    done ||= world?.flags?.dnd5e?.version || "";
    const needs = system.flags?.needsMigrationVersion;
    if ( system.flags ) system.flags.needsMigrationVersion = "0";
    if ( !done && world?.flags ) world.flags.dnd5e = { ...world.flags.dnd5e, version: system.version };
    return !!done && !!needs && newer(needs, done);
  } catch (err) {
    console.error("Sheet Companion | could not leave the data update to the desktop", err);
    return false;
  }
}
