import { test } from "node:test";
import assert from "node:assert/strict";
import { remap, wantOf } from "../src/engine/remap.ts";

const P = (kind: string, msg: any) => ({ kind, player: 0, hint: null, source: null, msg }) as any;
const c = (code: number, location: number, sequence: number, description?: number) => ({ code, location, sequence, ...(description != null ? { description } : {}) });

test("idle: the same card is found at its new index; a hand card may move", () => {
  const before = P("SELECT_IDLECMD", { activates: [c(1, 2, 0, 10), c(2, 2, 1, 20)] });
  const a = { t: "idle", action: "activate", index: 1 } as const;
  const w = wantOf(before, a);
  const after = P("SELECT_IDLECMD", { activates: [c(2, 2, 0, 20)] }); // card 1 left the hand: card 2 moved to sequence 0
  assert.deepEqual(remap(after, a, w), { ...a, index: 0 });
});

test("idle: a card with two effects keeps the same effect", () => {
  const before = P("SELECT_IDLECMD", { activates: [c(5, 4, 2, 1), c(5, 4, 2, 2)] });
  const w = wantOf(before, { t: "idle", action: "activate", index: 1 });
  const after = P("SELECT_IDLECMD", { activates: [c(5, 4, 2, 2)] });
  assert.equal((remap(after, { t: "idle", action: "activate", index: 1 }, w) as any).index, 0);
});

test("a field card must stay in its zone", () => {
  const w = wantOf(P("SELECT_CARD", { selects: [c(7, 4, 1)] }), { t: "indices", indices: [0] });
  assert.equal(remap(P("SELECT_CARD", { selects: [c(7, 4, 3)] }), { t: "indices", indices: [0] }, w), null);
});

test("several cards: each found once, in the chosen order (two Deck copies)", () => {
  const before = P("SELECT_CARD", { selects: [c(9, 1, 0), c(9, 1, 1), c(4, 1, 2)] });
  const w = wantOf(before, { t: "indices", indices: [2, 0, 1] });
  const after = P("SELECT_CARD", { selects: [c(4, 1, 0), c(9, 1, 5), c(9, 1, 7)] });
  assert.deepEqual(remap(after, { t: "indices", indices: [2, 0, 1] }, w), { t: "indices", indices: [0, 1, 2] });
});

test("a card no longer offered, or another question, stops the replay", () => {
  const w = wantOf(P("SELECT_CHAIN", { selects: [c(3, 2, 0, 1)] }), { t: "index", index: 0 });
  assert.equal(remap(P("SELECT_CHAIN", { selects: [c(8, 2, 0, 1)] }), { t: "index", index: 0 }, w), null);
  assert.equal(remap(P("SELECT_IDLECMD", {}), { t: "index", index: 0 }, w), null);
});

test("answers without cards pass through; passing stays passing", () => {
  const y = { t: "yesno", yes: true } as const;
  assert.deepEqual(remap(P("SELECT_EFFECTYN", {}), y, wantOf(P("SELECT_EFFECTYN", {}), y)), y);
  const pass = { t: "index", index: null } as const;
  assert.deepEqual(remap(P("SELECT_CHAIN", { selects: [] }), pass, wantOf(P("SELECT_CHAIN", { selects: [c(1, 2, 0)] }), pass)), pass);
});

test("Extra Deck: found by code wherever it sits", () => {
  const w = wantOf(P("SELECT_UNSELECT_CARD", { select_cards: [c(11, 64, 400), c(12, 64, 401)], unselect_cards: [] }), { t: "index", index: 1 });
  assert.equal((remap(P("SELECT_UNSELECT_CARD", { select_cards: [c(12, 64, 3)], unselect_cards: [] }), { t: "index", index: 1 }, w) as any).index, 0);
});
