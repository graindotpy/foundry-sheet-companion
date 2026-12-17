/**
 * Turn Foundry's running combat into plain JSON for the Encounter page.
 * It shows what Foundry's own combat tracker would show this user, by the same rules (Foundry 13):
 *   - a combatant is listed only if `combatant.visible` (a hidden one is the GM's and its owner's to see)
 *   - hit points only for an observer or better of that combatant
 *   - the name is the combatant's own name; conditions are the actor's temporary effects
 * Duck-typed and defensive like extract.mjs: no Foundry globals, and nothing here changes anything.
 */
import { list } from "./extract.mjs";

const num = v => {
  const n = Number(v);
  return ((v === null) || (v === undefined) || (v === "") || !Number.isFinite(n)) ? null : n;
};
const has = (set, key) => !!set && ((typeof set.has === "function") ? set.has(key) : list(set).includes(key));

/**
 * The encounter this client should show: an active one, the active scene's before one that belongs to no scene,
 * before any other. Foundry's own choice (`game.combat`) depends on its sidebar and on the scene being viewed,
 * neither of which means much on a client that draws no map.
 * @param {*} combats  game.combats
 * @returns {object|null}
 */
export function pickCombat(combats) {
  const active = list(combats).filter(c => c?.active);
  return active.find(c => c.scene?.active) ?? active.find(c => !c.scene) ?? active[0] ?? null;
}

/**
 * @param {object|null} combat  A Combat document.
 * @param {object} [opts]
 * @param {boolean} [opts.isGM]            Whether this user is a GM.
 * @param {number} [opts.observer]         CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER.
 * @param {string} [opts.defeatedStatus]   CONFIG.specialStatusEffects.DEFEATED.
 * @returns {object|null}  { id, round, started, turn, combatants:[{ id, name, initiative, active, defeated, hidden, mine, hp, conditions }] }
 */
export function extractEncounter(combat, { isGM = false, observer = 2, defeatedStatus = "dead" } = {}) {
  if ( !combat ) return null;
  const turns = list(combat.turns?.length ? combat.turns : combat.combatants);
  const current = Number.isInteger(combat.turn) ? turns[combat.turn] : null;
  const seen = turns.filter(c => c && (c.visible ?? (c.isOwner || !c.hidden)));
  // Like Foundry's tracker: decimals are shown for everyone as soon as one initiative has them.
  const decimals = seen.some(c => (num(c.initiative) !== null) && !Number.isInteger(num(c.initiative)));
  const combatants = seen.map(c => {
    const actor = c.actor ?? null;
    const effects = list(actor?.temporaryEffects);
    const permission = isGM ? Infinity : (num(c.permission) ?? (c.isOwner ? Infinity : 0));
    const points = actor?.system?.attributes?.hp;
    const initiative = num(c.initiative);
    return {
      id: String(c.id ?? ""),
      name: String(c.name ?? ""),
      initiative: initiative === null ? "" : (decimals ? initiative.toFixed(2) : String(initiative)),
      active: c === current,
      defeated: !!(c.isDefeated ?? c.defeated) || effects.some(e => has(e?.statuses, defeatedStatus)),
      hidden: !!c.hidden,
      // "You": a player's own combatant. A GM owns everything, so nothing is marked for a GM.
      mine: !isGM && !!c.isOwner,
      hp: (points && (permission >= observer) && (num(points.max) !== null || num(points.value) !== null))
        ? { value: num(points.value) ?? 0, max: num(points.effectiveMax ?? points.max) ?? 0, temp: num(points.temp) ?? 0 } : null,
      conditions: effects.filter(e => !has(e?.statuses, defeatedStatus)).map(e => String(e?.name ?? "")).filter(Boolean)
    };
  });
  const round = num(combat.round) ?? 0;
  return { id: String(combat.id ?? ""), round, started: round > 0, turn: combatants.findIndex(c => c.active), combatants };
}
