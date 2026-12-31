// Deck-only (sim:open cards "deck"): only the deck's own cards reach the duel, checked where cards enter it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";
import { deckOnlyProblem } from "../src/engine/deckonly.ts";

const { env } = await nodeEngine();
const id = (name: string) => [...env.db.rows.values()].find((r) => r[9] === name && !r[1])![0];
const POT = id("Pot of Greed"), SKULL = id("Summoned Skull"), BEWD = id("Blue-Eyes White Dragon"), STARDUST = id("Stardust Dragon"), ASH = id("Ash Blossom & Joyous Spring");

const setup = (over: Partial<SimSetup> = {}): SimSetup => ({
  seed: 1, hand: [POT], field: [], grave: [], banished: [], opponent: { field: [], activate: [] },
  main: { mode: "list", cards: [POT, POT, ...Array(3).fill(BEWD), ...Array(10).fill(SKULL)] }, extra: { mode: "list", cards: [STARDUST] },
  banlist: null, top: [], deckOnly: true, ...over,
});

test("a deck's own cards play, and the hand's copies leave the Deck", () => {
  assert.equal(deckOnlyProblem(setup()), null);
  const s = new SimSession(env, setup());
  assert.equal(s.board().players[0].deckCodes!.filter((c: number) => c === POT).length, 1);
  assert.equal(s.duel.count(1, 1), 5, "no turn watchers for cards that can never come in");
  s.destroy();
});

const foreign: [string, Partial<SimSetup>][] = [
  ["a third copy of a 2-of in the hand", { hand: [POT, POT, POT] }],
  ["a card from outside in the hand", { hand: [ASH] }],
  ["copies split over hand and Graveyard", { hand: [POT, POT], grave: [POT] }],
  ["a card from outside on the field", { field: [{ code: ASH, location: "MZONE", sequence: 0, position: "ATK" }] }],
  ["a card from outside banished", { banished: [ASH] }],
  ["a card from outside on top of the Deck", { top: [ASH] }],
  ["an opponent's card on the field", { opponent: { field: [{ code: BEWD, location: "MZONE", sequence: 0, position: "ATK" }], activate: [] } }],
  ["an opponent's card activated", { opponent: { field: [], activate: [POT] } }],
  ["an opponent's card in hand", { opponent: { field: [], activate: [], hand: [ASH] } }],
  ["the every-card Deck", { main: { mode: "universal", copies: 3 } }],
  ["the every-monster Extra Deck", { extra: { mode: "all" } }],
  ["every Fusion Monster", { extra: { mode: "list", cards: [], fusions: true } }],
];
for (const [what, over] of foreign) test(`refused: ${what}`, () => {
  assert.ok(deckOnlyProblem(setup(over)));
  assert.throws(() => new SimSession(env, setup(over)), /deck/i);
  assert.equal(deckOnlyProblem({ ...setup(over), deckOnly: false }), null, "only deck-only is limited");
});

test("refused: cards brought in by an answer, live or in a stored log", () => {
  const s = new SimSession(env, setup());
  const ep = { t: "idle", action: "ep" } as const;
  assert.throws(() => s.answer(ep, [ASH]), /deck/i);
  assert.throws(() => s.answer(ep, undefined, [STARDUST]), /deck/i);
  assert.equal(s.log.length, 0, "a refused answer leaves the duel where it was");
  s.destroy();
  assert.ok(deckOnlyProblem(setup(), [{ answer: ep, sig: "", adds: [POT] }]));
  assert.ok(deckOnlyProblem(setup(), [{ answer: ep, sig: "", extra: [STARDUST] }]));
  assert.equal(deckOnlyProblem(setup(), [{ answer: ep, sig: "", adds: [], extra: [] }]), null);
});
