// extraSummons reads the combo's real duel: what a rebuilt board loses (how a monster was summoned, locks) still counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type LogEntry, type SimSetup } from "../src/engine/session.ts";
import { extraSummons } from "../src/engine/extrafx.ts";

const { env } = await nodeEngine();
const id = (name: string) => [...env.db.rows.values()].find((r) => r[9] === name && !r[1])![0];
const setup = (o: Partial<SimSetup> = {}): SimSetup => ({
  seed: 1, hand: [id("Sage with Eyes of Blue")], field: [], grave: [], banished: [], opponent: { field: [], activate: [] },
  main: { mode: "list", cards: Array(5).fill(id("Blue-Eyes White Dragon")) }, extra: { mode: "list", cards: [] }, banlist: null, top: [], ...o,
});
let s: SimSession | null = null;
const at = (su: SimSetup) => (L: LogEntry[]) => { s?.destroy(); s = new SimSession(env, su); for (const e of L) s.answer(e.answer, e.adds, e.extra); return s; };
/** Normal Summon the Sage, then play on with default answers back to the Main Phase. */
function summoned(su: SimSetup) {
  const d = new SimSession(env, su);
  const i = d.prompt!.msg.summons.findIndex((c: any) => c.code === id("Sage with Eyes of Blue"));
  d.answer({ t: "idle", action: "summon", index: i });
  while (d.prompt && d.prompt.kind !== "SELECT_IDLECMD") d.answer({ t: "auto" });
  const log = d.getLog(); d.destroy();
  return log;
}

test("a Normal Summoned monster counts: Salamangreat Almiraj (\"1 Normal Summoned/Set monster with 1000 or less ATK\")", () => {
  const su = setup(), log = summoned(su);
  const r = extraSummons(env, su, log, at(su));
  assert.ok(r.includes(id("Salamangreat Almiraj")), `Almiraj missing from ${r.length} results`);
  s?.destroy(); s = null;
});

test("a lock counts: Vanity's Fiend on the opponent's field leaves nothing to summon", () => {
  const su = setup({ opponent: { field: [{ code: id("Vanity's Fiend"), location: "MZONE", position: "ATK", sequence: 0 }], activate: [] } });
  const log = summoned(su);
  assert.deepEqual(extraSummons(env, su, log, at(su)), []);
  s?.destroy(); s = null;
});
