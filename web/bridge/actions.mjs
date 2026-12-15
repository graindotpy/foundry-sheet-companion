/**
 * What the sheet can ask for, as calls to dnd5e's own functions. Nothing here builds a formula or a chat message.
 * `env.getActor()` returns the live Actor5e; everything else is reached through it.
 */
import { list } from "./extract.mjs";

const whole = (v, fallback = 0) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : fallback;
};

/** The count a write should end on: the live count moved by `delta`, or the given `value`. */
const target = (current, value, delta) => (delta === undefined) || (delta === null) ? whole(value) : whole(current) + whole(delta);

export function createActions(env) {
  const actor = () => {
    const a = env.getActor();
    if ( !a ) throw new Error("No character is assigned to you in this game.");
    return a;
  };
  const item = id => {
    const found = actor().items?.get?.(id);
    if ( !found ) throw new Error("That item is no longer on the sheet.");
    return found;
  };
  const activity = (itemId, activityId) => {
    const acts = item(itemId).system?.activities;
    const found = activityId ? acts?.get?.(activityId) : list(acts).find(a => a.canUse !== false);
    if ( !found ) throw new Error("That can't be used.");
    return found;
  };
  /** A long press rolls straight away; a tap lets dnd5e show its own options. */
  const dialog = fast => fast ? { configure: false } : {};

  return {
    rollAbility: ({ ability, fast }) => actor().rollAbilityCheck({ ability }, dialog(fast)),
    rollSave: ({ ability, fast }) => actor().rollSavingThrow({ ability }, dialog(fast)),
    rollSkill: ({ skill, fast }) => actor().rollSkill({ skill }, dialog(fast)),
    rollTool: ({ tool, fast }) => actor().rollToolCheck({ tool }, dialog(fast)),
    rollInitiative: ({ fast } = {}) => fast ? actor().rollInitiative({ createCombatants: true }) : actor().rollInitiativeDialog(),
    rollDeathSave: ({ fast } = {}) => actor().rollDeathSave({}, dialog(fast)),
    rollHitDie: ({ denomination }) => actor().rollHitDie({ denomination }),

    /** Same as clicking the item on the desktop sheet. No template is placed: this client has no map. */
    useItem: ({ itemId, activityId }) => {
      const it = item(itemId);
      const usable = list(it.system?.activities).filter(a => a.canUse !== false);
      if ( !usable.length ) return it.use();
      return activity(itemId, activityId).use({ create: { measuredTemplate: false } });
    },
    rollAttack: ({ itemId, activityId, fast }) => activity(itemId, activityId).rollAttack({}, dialog(fast)),
    rollDamage: ({ itemId, activityId, fast }) => activity(itemId, activityId).rollDamage({}, dialog(fast)),

    // The sheet's own roll box answering dnd5e's roll window, which is open out of sight (bridge/prompts.mjs).
    promptSet: args => env.prompt?.set(args) ?? false,
    promptPress: args => {
      if ( !env.prompt ) throw new Error("That roll is no longer waiting.");
      return env.prompt.press(args);
    },
    promptCancel: args => env.prompt?.cancel(args) ?? false,

    describeItem: async ({ itemId }) => {
      const it = item(itemId);
      const html = await env.enrich(it.system?.description?.value ?? "", it);
      return { html };
    },

    /**
     * Damage comes off temporary HP first. dnd5e's concentration prompt is switched off for this update and raised
     * once from here, because with the desktop also connected both clients would otherwise raise it.
     */
    applyHp: async ({ mode, amount }) => {
      const a = actor();
      const hp = a.system?.attributes?.hp ?? {};
      const max = whole(hp.effectiveMax ?? hp.max);
      const n = Math.max(0, whole(amount));
      let value = whole(hp.value);
      let temp = whole(hp.temp);
      let lost = 0;
      if ( mode === "damage" ) {
        const fromTemp = Math.min(temp, n);
        temp -= fromTemp;
        const next = Math.max(0, value - (n - fromTemp));
        lost = fromTemp + (value - next);
        value = next;
      }
      else if ( mode === "heal" ) value = Math.min(max, value + n);
      else if ( mode === "set" ) {
        const next = Math.min(max, n);
        lost = Math.max(0, value - next);
        value = next;
      }
      else if ( mode === "temp" ) temp = n;
      else throw new Error(`Unknown HP change "${mode}".`);
      const concentrating = list(a.concentration?.effects).length > 0;
      await a.update({ "system.attributes.hp.value": value, "system.attributes.hp.temp": temp || null },
        { dnd5e: { concentrationCheck: false } });
      if ( (lost > 0) && concentrating && !env.concentrationDisabled?.() ) {
        const dc = a.getConcentrationDC?.(lost) ?? Math.max(10, Math.floor(lost / 2));
        await a.challengeConcentration({ dc });
      }
    },

    // The sheet's pips and steppers send a step (`delta`), which is applied to the count as it is when the write runs,
    // not as it was when the button was drawn: two quick taps then spend two. A plain `value` sets the count outright.
    setSlots: ({ key, value, delta }) => {
      const a = actor();
      const slot = a.system?.spells?.[key];
      if ( !/^[a-z0-9]+$/i.test(String(key)) || !slot ) throw new Error("Unknown spell slot.");
      return a.update({ [`system.spells.${key}.value`]: Math.min(whole(slot.max), Math.max(0, target(slot.value, value, delta))) });
    },
    setItemUses: ({ itemId, value, delta }) => {
      const it = item(itemId);
      const max = whole(it.system?.uses?.max);
      const next = Math.min(max, Math.max(0, target(it.system?.uses?.value, value, delta)));
      const source = it.system?._source?.uses ?? it.system?.uses ?? {};
      return ("spent" in source) ? it.update({ "system.uses.spent": max - next }) : it.update({ "system.uses.value": next });
    },
    setItemQuantity: ({ itemId, quantity, delta }) => {
      const it = item(itemId);
      return it.update({ "system.quantity": Math.max(0, target(it.system?.quantity, quantity, delta)) });
    },
    setEquipped: ({ itemId, equipped }) => item(itemId).update({ "system.equipped": !!equipped }),
    toggleInspiration: () => {
      const a = actor();
      return a.update({ "system.attributes.inspiration": !a.system?.attributes?.inspiration });
    },
    shortRest: () => actor().shortRest(),
    longRest: () => actor().longRest(),
    setRollMode: ({ mode }) => env.setRollMode(mode),
    /** Which of the user's own characters the sheet shows. Stored on this phone only. */
    chooseCharacter: ({ actorId }) => env.chooseCharacter(actorId)
  };
}

/**
 * Actions that are not a thing done to the character in their own right, so they may run while something else is in
 * progress: reading a description, and answering the roll box of a roll that is already under way.
 */
export const READ_ONLY = new Set(["describeItem", "promptSet", "promptPress", "promptCancel"]);

/**
 * Actions that read a number from the character and write a new one. Two of these sent close together must run one
 * after the other, or the second would start from the value the first is still changing. Switching character waits
 * in the same line, so a change that was sent for one character can never land on the next.
 */
export const SERIAL = new Set(["applyHp", "setSlots", "setItemUses", "setItemQuantity", "setEquipped", "toggleInspiration",
  "chooseCharacter"]);
