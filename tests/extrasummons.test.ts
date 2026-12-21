// extraSummons reads the combo's real duel: what a rebuilt board loses (how a monster was summoned, locks) still counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type LogEntry, type SimSetup } from "../src/engine/session.ts";
import { extraSummons } from "../src/engine/extrafx.ts";
import { optionalChain } from "../src/engine/remap.ts";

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

test("a chain window the pulled-in monsters open is passed: Yummy★Snatchy + Cooky☆Yummy reach the ★Yummy Way Synchros", () => {
  // Normal Summon Cupsy☆Yummy, Link Summon Yummy★Snatchy with it, Special Summon Cooky☆Yummy (it needs a Link-1). With every
  // Synchro pulled in, Snatchy's Quick Effect ("Synchro Summon using monsters you control") can chain to that summon.
  const su = setup({ hand: [id("Cupsy☆Yummy"), id("Cooky☆Yummy")], main: { mode: "universal", copies: 3, region: "TCG", refill: true }, extra: { mode: "list", cards: [], fusions: true } });
  const log: LogEntry[] = [
    { answer: { t: "idle", action: "summon", index: 0 }, sig: "" }, { answer: { t: "places", places: [{ player: 0, location: 4, sequence: 2 }] }, sig: "" },
    { answer: { t: "yesno", yes: false }, sig: "", extra: [id("Yummy★Snatchy")] }, { answer: { t: "idle", action: "spsummon", index: 0 }, sig: "" },
    { answer: { t: "index", index: 0 }, sig: "" }, { answer: { t: "places", places: [{ player: 0, location: 4, sequence: 5 }] }, sig: "" },
    { answer: { t: "yesno", yes: false }, sig: "" }, { answer: { t: "idle", action: "spsummon", index: 0 }, sig: "" },
    { answer: { t: "places", places: [{ player: 0, location: 4, sequence: 2 }] }, sig: "" }, { answer: { t: "position", position: 1 }, sig: "" },
  ];
  const r = extraSummons(env, su, log, at(su));
  assert.ok(r.includes(id("Cooky★Yummy Way")) && r.includes(id("Lollipo★Yummy Way")), `Yummy Way Synchros missing from ${r.length} results`);
  s?.destroy(); s = null;

  // "Add and summon" (pullExtra): the pulled-in Synchro opens Snatchy's chain window; passing it reaches its summon
  const way = id("Cooky★Yummy Way"), d = at(su)(log.slice(0, -1));
  d.answer(log.at(-1)!.answer, undefined, [way]);
  assert.ok(optionalChain(d.prompt), `expected Snatchy's chain window, got ${d.prompt?.kind}`);
  for (let n = 0; n < 8 && optionalChain(d.prompt); n++) d.answer({ t: "index", index: null });
  assert.equal(d.prompt?.kind, "SELECT_IDLECMD");
  const i = d.prompt!.msg.special_summons.findIndex((x: any) => x.code === way && x.location === 64);
  assert.ok(i >= 0, "Cooky★Yummy Way not offered after passing the chain");
  d.answer({ t: "idle", action: "spsummon", index: i });
  for (let n = 0; n < 20 && d.prompt && d.prompt.kind !== "SELECT_IDLECMD" && !optionalChain(d.prompt); n++) d.answer({ t: "auto" });
  assert.ok(d.board().players[0].monsters.some((m: any) => m?.code === way), "Cooky★Yummy Way is not on the field");
  d.destroy(); s = null;
});
