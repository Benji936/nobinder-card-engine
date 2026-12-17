// SimSession against the real engine and scripts: what a combo built in the simulator must still see.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";
import { LOC } from "../src/engine/core.ts";

const { env } = await nodeEngine();
const id = (name: string) => [...env.db.rows.values()].find((r) => r[9] === name && !r[1])![0];

test("a card brought in after a Tribute still knows a monster was Tributed this turn (Stardust Dragon - Victim Sanctuary)", () => {
  // its GY Quick Effect: "If a monster(s) in your possession was Tributed this turn" is tracked by a watcher its script
  // registers when its first copy is created; here the card only reaches the duel after the Tribute Summon
  const vs = id("Stardust Dragon - Victim Sanctuary");
  const su: SimSetup = {
    seed: 1, hand: [id("Summoned Skull"), id("Pot of Greed")], field: [{ code: id("Blue-Eyes White Dragon"), location: "MZONE", sequence: 0, position: "ATK" }],
    grave: [], banished: [], opponent: { field: [], activate: [] },
    main: { mode: "list", cards: Array(10).fill(id("Blue-Eyes White Dragon")) }, extra: { mode: "list", cards: [id("Stardust Dragon")] }, banlist: null, top: [],
  };
  const s = new SimSession(env, su);
  const toIdle = () => { while (s.prompt && s.prompt.kind !== "SELECT_IDLECMD") s.answer({ t: "auto" }); };
  s.answer({ t: "idle", action: "summon", index: s.prompt!.msg.summons.findIndex((c: any) => c.code === id("Summoned Skull")) });
  toIdle();
  s.duel.add(vs, LOC.GRAVE, 0, 1); // brought in mid-duel, as the simulator does with cards you add
  s.answer({ t: "idle", action: "sset", index: 0 });
  toIdle();
  const offered = s.prompt!.msg.activates.some((c: any) => c.code === vs && c.location === LOC.GRAVE);
  s.destroy();
  assert.ok(offered, "Victim Sanctuary's GY effect is not offered after a Tribute Summon");
});
