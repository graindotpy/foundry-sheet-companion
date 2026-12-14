/** Dev preview only: the sheet on a canned character, with a pretend bridge that answers like the real one. */
import { mount } from "./ui/app.mjs";

export async function startPreview(root, host, params) {
  const sheet = await (await fetch("/fixture.json")).json();
  const subs = new Set();
  const emit = e => subs.forEach(fn => fn(e));
  const bridge = {
    status: params.get("status") || "live",
    sheet,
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
      else if ( name.startsWith("roll") || (name === "useItem") ) {
        const d20 = 1 + Math.floor(Math.random() * 20);
        const roll = { id: String(Date.now()), label: `${name} ${Object.values(args)[0] ?? ""}`.trim(), total: d20 + 3,
          formula: "1d20 + 3", dice: `d20: ${d20}`, kind: "check", crit: d20 === 20, fumble: d20 === 1 };
        bridge.rolls = [roll, ...bridge.rolls].slice(0, 10);
        emit({ type: "roll", roll, rolls: bridge.rolls });
      }
      emit({ type: "sheet", sheet });
      return { ok: true };
    }
  };
  globalThis.previewBridge = bridge;
  return mount(root, bridge, host, { serverUrl: "https://foundry.example.com" });
}
