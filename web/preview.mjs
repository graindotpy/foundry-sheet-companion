/** Dev preview only: the sheet on a canned character, with a pretend bridge that answers like the real one. */
import { mount } from "./ui/app.mjs";

export async function startPreview(root, host, params) {
  let sheet = await (await fetch("/fixture.json")).json();
  // ?encounter=player shows a running fight as a player sees it; ?encounter=gm as a GM login with no character.
  const view = new URLSearchParams(location.search).get("encounter") ?? "";
  const gm = view === "gm";
  if ( gm ) sheet = { noCharacter: true, gm: true, userName: "Adam", rollMode: sheet.rollMode, versions: sheet.versions, characters: [] };
  const fighter = (id, name, initiative, hp, more = {}) => ({ id, name, initiative: String(initiative), active: false, defeated: false, hidden: false, mine: false, hp, conditions: [], ...more });
  const encounter = !view ? null : { id: "preview-fight", round: 3, started: true, turn: 1, combatants: [
    fighter("c1", "Hobgoblin Captain", 19, gm ? { value: 31, max: 39, temp: 0 } : null, { conditions: ["Hunter's Mark"] }),
    fighter("c2", "Akra Stonehammer", 17, { value: 31, max: 38, temp: 5 }, { active: true, mine: !gm, conditions: ["Bless", "Concentrating"] }),
    fighter("c3", "Sildar Hallwinter", 14, { value: 9, max: 27, temp: 0 }),
    ...(gm ? [fighter("c4", "Goblin Ambusher", 12, { value: 7, max: 7, temp: 0 }, { hidden: true })] : []),
    fighter("c5", "Goblin 1", 11, gm ? { value: 0, max: 7, temp: 0 } : null, { defeated: true }),
    fighter("c6", "Goblin 2", 8, gm ? { value: 4, max: 7, temp: 0 } : null, { conditions: ["Prone"] }),
    fighter("c7", "Wolf", "", gm ? { value: 11, max: 11, temp: 0 } : null)] };
  const subs = new Set();
  const emit = e => subs.forEach(fn => fn(e));
  // A stand-in for dnd5e's roll window: the same plain data the real bridge reads from it (bridge/prompts.mjs).
  let waiting = null;
  const promptFor = w => {
    const bonus = String(w.values["roll.0.situational"] ?? "").trim();
    return {
      id: "preview-roll", title: w.damage ? "Damage Roll" : "Attack Roll", subtitle: w.label,
      rolls: [{ formula: bonus ? `${w.base} + ${bonus}` : w.base, label: w.damage ? "Bludgeoning" : "Formula",
        fields: [{ name: "roll.0.situational", kind: "text", label: "", placeholder: "Situational Bonus?", value: bonus }] }],
      fields: [
        ...(w.damage ? [] : [{ name: "attackMode", kind: "select", label: "Attack Mode", value: w.values.attackMode ?? "oneHanded",
          options: [{ value: "oneHanded", label: "One-Handed" }, { value: "twoHanded", label: "Two-Handed" }] }]),
        { name: "rollMode", kind: "select", label: "Roll Mode", value: w.values.rollMode ?? "publicroll",
          options: [{ value: "publicroll", label: "Public Roll" }, { value: "gmroll", label: "Private GM Roll" },
            { value: "blindroll", label: "Blind GM Roll" }, { value: "selfroll", label: "Self Roll" }] }],
      buttons: w.damage
        ? [{ action: "critical", label: "Critical Hit" }, { action: "normal", label: "Normal", primary: true }]
        : [{ action: "advantage", label: "Advantage" }, { action: "normal", label: "Normal", primary: true }, { action: "disadvantage", label: "Disadvantage" }]
    };
  };
  const rolled = (w, action) => {
    const die = n => 1 + Math.floor(Math.random() * n);
    const fixed = Number(new URLSearchParams(location.search).get("d20")) || 0;
    const d20 = fixed || die(20);
    const d6 = die(6);
    const roll = w.damage
      ? { id: String(Date.now()), label: w.label, total: d6 + 3 + (action === "critical" ? die(6) : 0), formula: action === "critical" ? "2d6 + 3" : "1d6 + 3",
        dice: `d6: ${d6}`, kind: "damage", crit: false, fumble: false }
      : { id: String(Date.now()), label: w.label, total: d20 + 5, formula: action === "normal" ? "1d20 + 5" : action === "advantage" ? "2d20kh + 5" : "2d20kl + 5",
        dice: `d20: ${d20}`, kind: "attack", crit: d20 === 20, fumble: d20 === 1 };
    bridge.rolls = [roll, ...bridge.rolls].slice(0, 10);
    emit({ type: "roll", roll, rolls: bridge.rolls, own: true });
  };
  const bridge = {
    status: params.get("status") || "live",
    sheet,
    encounter,
    rolls: [],
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    async act(name, args) {
      if ( name === "describeItem" ) {
        return { ok: true, data: { html: "<p>You make a melee attack with this weapon. On a hit, the target takes the damage shown.</p>" } };
      }
      if ( name === "applyHp" ) {
        const hp = sheet.hp;
        if ( args.mode === "damage" ) hp.value = Math.max(0, hp.value - args.amount);
        if ( args.mode === "heal" ) hp.value = Math.min(hp.max, hp.value + args.amount);
        if ( args.mode === "set" ) hp.value = Math.min(hp.max, args.amount);
        if ( args.mode === "temp" ) hp.temp = args.amount;
      }
      else if ( name === "setSlots" ) sheet.slots.find(s => s.key === args.key).value = args.value;
      else if ( name === "setRollMode" ) sheet.rollMode = args.mode;
      else if ( name === "toggleInspiration" ) sheet.inspiration = !sheet.inspiration;
      else if ( name === "promptSet" ) {
        Object.assign(waiting.values, args.values);
        emit({ type: "prompt", prompt: promptFor(waiting) });
        return { ok: true };
      }
      else if ( name === "promptCancel" ) {
        waiting = null;
        emit({ type: "prompt", prompt: null });
        return { ok: true };
      }
      else if ( name === "promptPress" ) {
        Object.assign(waiting.values, args.values);
        const done = waiting;
        waiting = null;
        emit({ type: "prompt", prompt: null });
        rolled(done, args.action);
      }
      else if ( name.startsWith("roll") || (name === "useItem") ) {
        const damage = name === "rollDamage";
        const what = { damage, label: damage ? "Mace: damage" : name === "useItem" ? "Mace: attack" : `${name.slice(4)} ${Object.values(args)[0] ?? ""}`.trim(),
          base: damage ? "1d6 + 3" : "1d20 + 5", values: {} };
        if ( args.fast ) rolled(what, "normal");
        else {
          waiting = what;
          emit({ type: "prompt", prompt: promptFor(waiting) });
        }
      }
      emit({ type: "sheet", sheet });
      return { ok: true };
    }
  };
  globalThis.previewBridge = bridge;
  return mount(root, bridge, host, { serverUrl: "https://foundry.example.com" });
}
