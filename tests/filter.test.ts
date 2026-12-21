// The card search filters (src/sim/filter.ts) on the real card data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { archIndex, chips, empty, matches, toggle, without, type Filter, type Row } from "../src/sim/filter.ts";

const rows: Row[] = JSON.parse(readFileSync(new URL("../public/data/cards.json", import.meta.url), "utf8"));
const arch = archIndex(JSON.parse(readFileSync(new URL("../public/data/setnames.json", import.meta.url), "utf8")));
const row = (name: string) => rows.find((r) => r[9] === name && !r[1])!;
const ok = (name: string, f: Partial<Filter>) => matches(row(name), { ...empty(), ...f }, arch);

test("kind, frame and Tuner: Synchro + Tuner keeps Synchro Tuners only", () => {
  assert.ok(ok("Cooky★Yummy Way", { kind: "m", frames: ["synchro"], traits: ["tuner"] }));
  assert.ok(!ok("Stardust Dragon", { frames: ["synchro"], traits: ["tuner"] }));
  assert.ok(ok("Stardust Dragon", { frames: ["xyz", "synchro"] }), "frames are OR");
  assert.ok(!ok("Pot of Greed", { kind: "m" }));
  assert.ok(!ok("Ash Blossom & Joyous Spring", { frames: ["normal"] }) && ok("Ash Blossom & Joyous Spring", { frames: ["effect"] }));
  assert.ok(!ok("Stardust Dragon", { frames: ["effect"] }), "Effect is the orange frame, not Extra Deck effect monsters");
});

test("attribute, type, level and stat ranges", () => {
  assert.ok(ok("Blue-Eyes White Dragon", { attrs: [16], races: [8192], lv: [8, 8], atk: [3000, null], def: [null, 2500] }));
  assert.ok(!ok("Blue-Eyes White Dragon", { attrs: [32] }));
  assert.ok(!ok("Blue-Eyes White Dragon", { def: [null, 2000] }));
  assert.ok(ok("Yummy★Snatchy", { frames: ["link"], lv: [1, 1] }), "Link rating counts as the level");
  assert.ok(!ok("Yummy★Snatchy", { def: [0, null] }), "Link monsters have no DEF");
  assert.ok(!ok("Pot of Greed", { atk: [0, null] }), "monster filters drop Spells");
});

test("Spell/Trap subtypes", () => {
  assert.ok(ok("Called by the Grave", { subs: ["quickplay"] }) && !ok("Called by the Grave", { subs: ["continuous"] }));
  assert.ok(ok("Pot of Greed", { subs: ["normal"] }) && ok("Solemn Judgment", { kind: "t", subs: ["counter"] }));
  assert.ok(!ok("Ash Blossom & Joyous Spring", { subs: ["normal"] }));
});

test("archetype uses EDOPro's setcode rule", () => {
  assert.ok(ok("Cooky★Yummy Way", { arch: "Yummy" }) && ok("Yummy★Snatchy", { arch: "Yummy" }));
  assert.ok(!ok("Blue-Eyes White Dragon", { arch: "Yummy" }));
  assert.ok(ok("Blue-Eyes White Dragon", { arch: "Blue-Eyes" }));
});

test("chips list and remove the active filters", () => {
  let f: Filter = toggle(toggle({ ...empty(), kind: "m", atk: [1000, null] }, "attrs", 16), "frames", "synchro");
  assert.deepEqual(chips(f).map((c) => c.label), ["Monsters", "Synchro", "LIGHT", "ATK ≥ 1000"]);
  f = without(without(f, "attrs:16"), "atk");
  assert.deepEqual(chips(f).map((c) => c.key), ["kind", "frames:synchro"]);
  assert.deepEqual(toggle(f, "frames", "synchro").frames, []);
});
