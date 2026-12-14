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
const TYPES = new Set(["Actor", "Item", "ActiveEffect"]);

/** Pick another user to attribute a foreign same-user change to: an active GM if there is one. */
export function standIn(users, userId) {
  const others = users.filter(u => u.id !== userId);
  return (others.find(u => u.isGM && u.active) ?? others.find(u => u.isGM) ?? others[0])?.id ?? null;
}

/** The broadcast as this client should see it. Pure. */
export function relabel(response, userId, standInId) {
  if ( !response || (response.userId !== userId) || !standInId || !TYPES.has(response.type) ) return response;
  return { ...response, userId: standInId };
}

/**
 * Wrap the listeners Foundry registered for document broadcasts.
 * @returns {boolean} Whether the guard is in place.
 */
export function installGuard({ socket, getUsers, userId }) {
  try {
    const listeners = socket.listeners("modifyDocument");
    if ( !listeners.length ) return false;
    socket.off("modifyDocument");
    for ( const fn of listeners ) {
      socket.on("modifyDocument", (response, ...rest) => fn(relabel(response, userId, standIn(getUsers(), userId)), ...rest));
    }
    return true;
  } catch (err) {
    console.error("Sheet Companion | could not install the same-user guard", err);
    return false;
  }
}
