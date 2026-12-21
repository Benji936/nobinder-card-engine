// The combo video's pure parts (src/sim/video.ts) and the animation schedule it shares with Show (anim.ts script).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SHOW_MS, END_MS, bezier, fileName, fit, handBoxes, keyBox, layout, pickType, placeKey, progress, script, segments, stepAt, wrap } from "../src/sim/video.ts";

const W = (controller: number, location: number, sequence: number) => ({ controller, location, sequence });

test("each step gets Show's 1× time, the end board a little more", () => {
  const s = segments(4);
  assert.deepEqual(s.starts, [0, SHOW_MS, 2 * SHOW_MS, 3 * SHOW_MS]);
  assert.equal(s.total, 4 * SHOW_MS + END_MS);
  assert.deepEqual(stepAt(SHOW_MS + 5, 4), { i: 1, t: 5 });
  assert.equal(stepAt(s.total, 4).i, 3); // the end hold stays on the last step
  assert.equal(segments(0).total, 0);
});

test("script: Show's timing — flies 110 ms apart (45 ms with more than 8 moves), summons flash late, chains take a slot", () => {
  const mv = (from: number, to: number, card = 1) => ({ name: "MOVE", card, from: W(0, from, 0), to: W(0, to, 0) });
  const cs = script([mv(2, 4), { name: "SPSUMMONING", controller: 0, location: 4, sequence: 0 }, { name: "CHAINING", controller: 0, location: 4, sequence: 0 }, mv(4, 16)]);
  assert.deepEqual(cs.map((c) => [c.fx, c.at]), [["fly", 0], ["summon", 110 + 340 * 0.6], ["activate", 110], ["fly", 220]]);
  // a card that stays where it was doesn't fly
  assert.equal(script([{ name: "MOVE", card: 1, from: W(0, 4, 2), to: W(0, 4, 2) }]).length, 0);
  const many = script(Array.from({ length: 9 }, () => mv(1, 2)));
  assert.deepEqual([many[1].at, many[0].ms], [45, 240]);
  // a draw flies from the Deck to the last hand card
  const [d] = script([{ name: "DRAW", player: 0, drawn: [{ code: 7 }] }]);
  assert.equal(d.fx === "fly" && d.to.sequence, -1);
});

test("progress holds 0 before a cue starts (fill: both) and 1 after", () => {
  const c = { fx: "fly", at: 100, ms: 200 } as any;
  assert.deepEqual([progress(c, 0), progress(c, 200), progress(c, 900)], [0, 0.5, 1]);
});

test("bezier matches the CSS curve's ends and shape", () => {
  const lin = bezier(0, 0, 1, 1), fly = bezier(0.2, 0.7, 0.2, 1);
  assert.ok(Math.abs(lin(0.3) - 0.3) < 1e-6);
  assert.equal(fly(0), 0); assert.equal(fly(1), 1);
  assert.ok(fly(0.5) > 0.8 && fly(0.5) < 1); // fast start, long settle
});

test("layouts fit the frame: the 7×3 mat, no zone off screen, zones don't overlap", () => {
  for (const a of ["16:9", "9:16"] as const) {
    const L = layout(a), zs = Object.values(L.zones);
    assert.equal(zs.length, 17);
    for (const b of [...zs, L.hero, L.cap, L.handRow, L.opp]) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= L.W + 0.01 && b.y + b.h <= L.H + 0.01, `${a} ${JSON.stringify(b)}`);
    for (const b of zs) assert.ok(Math.abs(b.w / b.h - 0.69) < 0.01);
    assert.ok(L.zones["4.0"].x > L.zones["8.5"].x && L.zones["4.0"].y === L.zones["8.5"].y); // M1 right of the Field Zone
    assert.ok(L.zones["8.0"].y > L.zones["4.0"].y && L.zones["4.5"].y < L.zones["4.0"].y); // S/T under, EMZ over
  }
});

test("hand cards spread, then overlap to stay in the row", () => {
  const row = { x: 0, y: 0, w: 500, h: 100 };
  const few = handBoxes(row, 3), lots = handBoxes(row, 20);
  assert.ok(few[1].x - few[0].x > few[0].w); // a gap
  assert.ok(lots[19].x + lots[19].w <= 500.01 && lots[0].x >= -0.01);
});

test("placeKey follows anim.ts placeEl: zones, piles, hand by sequence, materials under their monster, the opponent", () => {
  const hand = [{ sequence: 0 }, { sequence: 2 }];
  assert.equal(placeKey(W(0, 4, 3), hand), "4.3");
  assert.equal(placeKey(W(0, 8, 5), hand), "8.5");
  assert.equal(placeKey(W(0, 0x100, 0), hand), "8.5"); // Field Zone
  assert.equal(placeKey(W(0, 0x84, 1), hand), "4.1"); // Xyz material
  assert.equal(placeKey(W(0, 16, 0), hand), "p16");
  assert.equal(placeKey(W(0, 2, 2), hand), "h1");
  assert.equal(placeKey(W(0, 2, -1), hand), "h1"); // a draw: the last card
  assert.equal(placeKey(W(1, 4, 0), hand), "opp");
  const L = layout("16:9");
  assert.equal(keyBox(L, "p16", 0), L.zones.p16);
  assert.deepEqual(keyBox(L, "h1", 2), handBoxes(L.handRow, 2)[1]);
});

test("fit: a landscape box turns the card", () => {
  assert.equal(fit({ x: 0, y: 0, w: 69, h: 100 }).rot, 0);
  const f = fit({ x: 0, y: 0, w: 100, h: 69 });
  assert.equal(f.rot, 90); assert.ok(Math.abs(f.h - 100) < 0.01);
});

test("wrap: lines that fit, the last one cut with …", () => {
  const m = (s: string) => s.length * 10;
  assert.deepEqual(wrap("Activate Fire King Avatar Arvata", 130, m), ["Activate Fire", "King Avatar", "Arvata"]);
  const cut = wrap("one two three four five six seven", 90, m, 2);
  assert.equal(cut.length, 2); assert.ok(cut[1].endsWith("…") && m(cut[1]) <= 90);
  assert.deepEqual(wrap("", 50, m), []);
});

test("fileName: the combo's name, safe on every OS", () => {
  assert.equal(fileName("Snake-Eye: 1 card <combo>?", "mp4"), "Snake-Eye 1 card combo.mp4");
  assert.equal(fileName("  ..  ", "webm"), "combo.webm");
  assert.equal(fileName("a/b\\c", "webm"), "a b c.webm");
  assert.ok(fileName("x".repeat(300), "mp4").length <= 84);
});

test("pickType prefers MP4, falls back to WebM, null when nothing records", () => {
  assert.deepEqual(pickType((t) => t.startsWith("video/webm")), { type: "video/webm;codecs=vp9", ext: "webm" });
  assert.deepEqual(pickType((t) => t === "video/mp4"), { type: "video/mp4", ext: "mp4" });
  assert.equal(pickType(() => false), null);
});
