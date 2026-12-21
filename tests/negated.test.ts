// The board carries each card's engine status: STATUS_DISABLED (0x1) is what the field marks as "effects negated".
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";

const { env } = await nodeEngine();
const id = (name: string) => [...env.db.rows.values()].find((r) => r[9] === name && !r[1])![0];
const setup = (o: Partial<SimSetup>): SimSetup => ({
  seed: 1, hand: [], field: [], grave: [], banished: [], opponent: { field: [], activate: [] },
  main: { mode: "list", cards: Array(5).fill(id("Blue-Eyes White Dragon")) }, extra: { mode: "list", cards: [] }, banlist: null, top: [], ...o,
});
const NEG = 0x1;

test("Skill Drain face-up on the opponent's field: the Normal Summoned Sage is negated, and was not before", () => {
  for (const drain of [false, true]) {
    const d = new SimSession(env, setup({
      hand: [id("Sage with Eyes of Blue")],
      opponent: { field: drain ? [{ code: id("Skill Drain"), location: "SZONE", position: "ATK", sequence: 0 }] : [], activate: [] },
    }));
    const i = d.prompt!.msg.summons.findIndex((c: any) => c.code === id("Sage with Eyes of Blue"));
    d.answer({ t: "idle", action: "summon", index: i });
    while (d.prompt && d.prompt.kind !== "SELECT_IDLECMD") d.answer({ t: "auto" });
    const sage = d.board().players[0].monsters.find((c: any) => c?.code === id("Sage with Eyes of Blue"));
    assert.equal(typeof sage.status, "number");
    assert.equal(!!(sage.status & NEG), drain, `Skill Drain ${drain ? "on" : "off"}: status ${sage.status}`);
    d.destroy();
  }
});

test("Infinite Impermanence from the hand (you control no cards) negates the opponent's face-up monster, read from the board", () => {
  const ash = id("Ash Blossom & Joyous Spring"), imperm = id("Infinite Impermanence");
  const d = new SimSession(env, setup({ hand: [imperm], opponent: { field: [{ code: ash, location: "MZONE", position: "ATK", sequence: 0 }], activate: [] } }));
  const target = () => d.board().players[1].monsters.find((c: any) => c?.code === ash);
  assert.equal(target().status & NEG, 0);
  // the first chain window of the turn (Standby Phase) offers it
  const i = d.prompt!.kind === "SELECT_CHAIN" ? d.prompt!.msg.selects.findIndex((c: any) => c.code === imperm) : -1;
  assert.ok(i >= 0, "Impermanence is offered");
  d.answer({ t: "index", index: i });
  while (d.prompt && d.prompt.kind !== "SELECT_IDLECMD") d.answer({ t: "auto" });
  assert.equal(target().status & NEG, NEG, `status ${target().status}`);
  d.destroy();
});
