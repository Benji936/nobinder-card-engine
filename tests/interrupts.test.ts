// The interruption map, against the real engine: opponent hand cards never change your combo, and the engine offers
// each preset hand trap where its text allows it. Plus the grouping helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";
import { stepWindows, windowSummary, shortName } from "../src/sim/interrupts.ts";

const { env } = await nodeEngine();
const id = (name: string) => [...env.db.rows.values()].find((r) => r[9] === name && !r[1])![0];
const name = (c: number) => env.db.get(c)![9];
// a combo saved with the session code from before the map: Reinforcement of the Army (search, shuffle), Pot of Greed
// (draw), Marauding Captain (Normal Summon, trigger, Special Summon), Monster Reborn ×3 (5th summon), End Phase
const saved = JSON.parse(readFileSync(new URL("./fixtures/saved-combo-c18329a.json", import.meta.url), "utf8"));
const PRESET = ["Ash Blossom & Joyous Spring", "Effect Veiler", "Infinite Impermanence", "Nibiru, the Primal Being", "Ghost Belle & Haunted Mansion", "Droll & Lock Bird"];

const play = (setup: SimSetup) => {
  const s = new SimSession(env, setup);
  s.replay(saved.log);
  const out = { diverged: s.diverged, ended: s.ended, log: s.getLog(), events: s.steps.map((x) => x.events), windows: s.steps.map((x) => x.windows) };
  s.destroy();
  return out;
};

test("a combo saved before the map replays exactly as recorded: same answers, same events, no windows", () => {
  const r = play(saved.setup);
  assert.equal(r.diverged, null);
  assert.ok(r.ended);
  assert.deepEqual(r.log, saved.log);
  assert.deepEqual(r.events, saved.events);
  assert.ok(r.windows.every((w) => w === undefined));
});

test("cards in the opponent's hand leave your shuffle, draws and every event unchanged", () => {
  const events = saved.events.flat();
  assert.ok(events.some((e: any) => e.name === "SHUFFLE_DECK") && events.some((e: any) => e.name === "DRAW"), "the fixture must shuffle and draw");
  const r = play({ ...saved.setup, opponent: { ...saved.setup.opponent, hand: PRESET.map(id) } });
  assert.equal(r.diverged, null);
  assert.deepEqual(r.log, saved.log);
  assert.deepEqual(r.events, saved.events);
});

test("the engine offers each preset hand trap where its text allows it", () => {
  const r = play({ ...saved.setup, opponent: { ...saved.setup.opponent, hand: PRESET.map(id) } });
  // window → "card that opened it: offered names"; the engine's own legality, read back by card
  const seen = r.windows.flatMap((ws) => (ws ?? []).map((w) => ({ on: w.on && name(w.on), codes: w.codes.map(name) })));
  const at = (card: string) => seen.filter((w) => w.on === card).flatMap((w) => w.codes);
  const anywhere = (card: string) => seen.some((w) => w.codes.includes(card));
  assert.ok(at("Reinforcement of the Army").includes("Ash Blossom & Joyous Spring"), "Ash on a search");
  assert.ok(at("Pot of Greed").includes("Ash Blossom & Joyous Spring"), "Ash on a draw effect");
  assert.ok(!at("Marauding Captain").includes("Ash Blossom & Joyous Spring"), "no Ash on a Special Summon from the hand");
  assert.ok(at("Marauding Captain").includes("Effect Veiler") && at("Marauding Captain").includes("Infinite Impermanence"), "Veiler and Imperm on a monster effect");
  assert.ok(at("Monster Reborn").includes("Ghost Belle & Haunted Mansion"), "Ghost Belle on a card leaving the GY");
  assert.ok(!at("Reinforcement of the Army").includes("Ghost Belle & Haunted Mansion"));
  assert.ok(anywhere("Droll & Lock Bird"), "Droll after a card added from the Deck");
  const firstDroll = r.windows.findIndex((ws) => ws?.some((w) => w.codes.includes(id("Droll & Lock Bird"))));
  const firstAdd = saved.events.findIndex((ev: any[]) => ev.some((e) => e.name === "MOVE" && e.to.location === 2 && e.from.location === 1));
  assert.ok(firstDroll >= firstAdd, "Droll not before the search resolves");
  // Nibiru: only once 5 monsters were summoned (Captain, Command Knight, 3 Monster Reborn)
  const summons = saved.events.map((ev: any[]) => ev.filter((e) => e.name === "SUMMONING" || e.name === "SPSUMMONING").length);
  const nib = r.windows.findIndex((ws) => ws?.some((w) => w.codes.includes(id("Nibiru, the Primal Being"))));
  assert.ok(nib > 0, "Nibiru offered");
  assert.equal(summons.slice(0, nib + 1).reduce((a: number, b: number) => a + b, 0), 5, "Nibiru first offered right after the 5th summon");
});

test("windows group by step; the summary lists every hand card, even one never offered", () => {
  const steps = [{}, { windows: [{ codes: [1] }] }, { windows: [{ codes: [2, 1] }, { codes: [3] }] }, {}, { windows: [{ codes: [2] }] }];
  const per = stepWindows(steps, [{ start: 0, end: 0 }, { start: 1, end: 2 }, { start: 3, end: 4 }]);
  assert.deepEqual(per, [[], [1, 2, 3], [2]]);
  assert.deepEqual(windowSummary(per, [2, 9, 2]), [{ code: 2, steps: [1, 2] }, { code: 9, steps: [] }]);
});

test("short names", () => {
  assert.equal(shortName("Ash Blossom & Joyous Spring"), "Ash Blossom");
  assert.equal(shortName("Nibiru, the Primal Being"), "Nibiru");
  assert.equal(shortName("Effect Veiler"), "Effect Veiler");
});
