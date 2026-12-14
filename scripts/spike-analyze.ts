// Ad-hoc: node --experimental-strip-types scripts/spike-analyze.ts <cardId> [home] [poolSize]
import { nodeEngine } from "../src/node.ts";
import { analyze } from "../src/engine/analyze.ts";

const [card = "32807846", home = "HAND", size = "400"] = process.argv.slice(2);
const { env } = await nodeEngine();
const pool = [...env.db.rows.values()].filter((r) => !(r[3] & 0x4000)).map((r) => r[0]).filter((_, i) => i % 7 === 0).slice(0, +size);
const a = analyze(env, { card: +card, home: home as any, pool, zones: ["DECK", "HAND", "GRAVE", "REMOVED", "EXTRA"] });
const short = (ids: number[]) => `${ids.length} [${ids.slice(0, 4).map((i) => env.db.name(i)).join(", ")}${ids.length > 4 ? ", …" : ""}]`;
console.log(env.db.name(+card), "complete", a.complete, a.incompleteReasons, "errors", a.errors.slice(0, 3), a.timing);
for (const e of a.registeredEffects) console.log(" effect", e.typeNames.join("|"), "cat", e.categoryNames.join("|"), "range", e.rangeNames.join("|"), "cond/cost/tg/op", +e.hasCondition, +e.hasCost, +e.hasTarget, +e.hasOperation);
for (const b of a.branches) {
  console.log(` branch ${b.action.kind} desc=${b.action.description} options=${b.options} stopped=${b.stopped} err=${b.errors.slice(0, 2)}`);
  for (const o of b.operationInfo) console.log("   opinfo", o.categories.join("|"), o.count, o.locations.join("|"), o.possible ? "(possible)" : "");
  for (const i of b.interactions) console.log(`   ${i.role} ${i.action} ${i.hint} ${i.quantity.min}-${i.quantity.max}`, Object.entries(i.candidates).map(([z, ids]) => `${z}:${short(ids!)}`).join(" "));
  for (const m of b.movements) console.log(`   move ${env.db.name(m.code)} ${m.from}->${m.to} ${m.role} ${m.reason.join("|")}`);
}
