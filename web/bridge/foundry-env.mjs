/** Everything the bridge needs from Foundry, gathered in one place. This is the only file that reads Foundry's globals for the bridge. */
const ACTOR_KEY = "sheet-companion.actor";

export function createFoundryEnv() {
  const g = globalThis.game;
  const owned = () => g.actors.filter(a => (a.type === "character") && a.isOwner);
  const chosenId = () => { try { return localStorage.getItem(ACTOR_KEY) ?? ""; } catch { return ""; } };
  const TextEditor = globalThis.foundry?.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  const modes = Object.values(globalThis.CONST?.DICE_ROLL_MODES ?? {});
  return {
    userId: g.user.id,
    Hooks: globalThis.Hooks,
    config: globalThis.CONFIG?.DND5E ?? {},
    versions: { foundry: g.version, system: g.system?.version },
    modules: g.modules.filter(m => m.active).map(m => m.id),
    /** The character this user plays: the one picked on the More page, else the one assigned by the GM, else the first owned. */
    getActor: () => {
      const mine = owned();
      return mine.find(a => a.id === chosenId()) ?? (g.user.character?.isOwner ? g.user.character : null) ?? mine[0] ?? null;
    },
    listCharacters: () => owned().map(a => ({ id: a.id, name: a.name })),
    chooseCharacter: actorId => {
      if ( !owned().some(a => a.id === actorId) ) throw new Error("That character isn't yours.");
      try { localStorage.setItem(ACTOR_KEY, actorId); } catch { /* storage blocked */ }
    },
    getRollMode: () => g.settings.get("core", "rollMode"),
    setRollMode: mode => {
      if ( !modes.includes(mode) ) throw new Error("Unknown roll mode.");
      return g.settings.set("core", "rollMode", mode); // a client setting: stored in this browser only
    },
    toolLabel: key => globalThis.dnd5e?.documents?.Trait?.keyLabel?.(key, { trait: "tool" }) ?? key,
    enrich: (html, item) => TextEditor.enrichHTML(html, { rollData: item.getRollData?.() ?? {}, relativeTo: item, secrets: !!item.isOwner }),
    concentrationDisabled: () => {
      try { return !!g.settings.get("dnd5e", "disableConcentration"); } catch { return false; }
    }
  };
}
