// Phase 3 spike: run the real Reinforcement of the Army script and read the engine's candidate list.
import { nodeEngine } from "../src/node.ts";
import { Duel, LOC, POS } from "../src/engine/core.ts";
import { run } from "../src/engine/player.ts";
import { OcgMessageType as M, OcgResponseType as R, SelectIdleCMDAction as Idle } from "ocgcore-wasm";

const ROTA = 32807846;
const { env, timing } = await nodeEngine();
console.log("load", timing);

// candidate pool: monsters of mixed races/levels, nothing hand-filtered
const pool = [...env.db.rows.values()].filter((r) => (r[3] & 1) && !env.db.isExtra(r[0]) && !(r[3] & 0x4000)).slice(0, 300).map((r) => r[0]);

const duel = new Duel(env);
duel.add(ROTA, LOC.HAND, 0, POS.FACEDOWN_ATTACK);
for (const id of pool) duel.add(id, LOC.DECK);
for (let i = 0; i < 5; i++) duel.add(89631139, LOC.DECK, 1);
duel.start();

const t = performance.now();
const res = run(duel, (msg: any) => {
  if (msg.type === M.SELECT_IDLECMD) {
    const i = msg.activates.findIndex((a: any) => a.code === ROTA);
    if (i < 0) { console.log("RotA not activatable", msg); return "STOP"; }
    return { type: R.SELECT_IDLECMD, action: Idle.SELECT_ACTIVATE, index: i } as any;
  }
  if (msg.type === M.SELECT_CARD) return "STOP";
});
console.log("ms", (performance.now() - t).toFixed(1), "errors", duel.errors.slice(0, 5));
const sel = res.selections.at(-1)!;
console.log(sel.kind, sel.phase, "hint", sel.hint, "min/max", sel.min, sel.max, "candidates", sel.candidates.length);
const names = sel.candidates.map((c) => env.db.get(c.code)!).map((r) => `${r[9]} [race ${r[7]} lv ${r[6] & 0xff}]`);
console.log(names.slice(0, 15).join("\n"));
// cross-check against the DB (test-only reference, not used by the engine)
const expected = pool.filter((id) => { const r = env.db.get(id)!; return (r[7] & 0x1) && (r[6] & 0xff) <= 4; });
console.log("expected by DB attributes:", expected.length);
