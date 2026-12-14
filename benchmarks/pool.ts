// Universal Card Pool benchmark (Node). Measures real timings; nothing here is estimated.
// Run: npm run bench  [-- sizes=100,1000 zone=DECK card=32807846]
import { nodeEngine } from "../src/node.ts";
import { analyze, type Zone } from "../src/engine/analyze.ts";
import { OcgCoreInternal } from "ocgcore-wasm";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=")));
const sizes = (args.sizes ?? "100,1000,5000,10000,all").split(",");
const zone = (args.zone ?? "DECK") as Zone;
const card = +(args.card ?? 32807846);

const t0 = performance.now();
const { env, timing } = await nodeEngine();
console.log(`engine load: data ${timing.dataMs.toFixed(0)} ms, wasm instantiate ${timing.wasmMs.toFixed(0)} ms (total ${(performance.now() - t0).toFixed(0)} ms)`);
const heap = () => ((env.core as any)[OcgCoreInternal].module.HEAP8.length / 2 ** 20).toFixed(0);

// every main-deck-legal card (tokens excluded); deterministic order
const all = [...env.db.rows.values()].filter((r) => !(r[3] & 0x4000) && r[0] !== card).map((r) => r[0]);
console.log(`catalogue: ${all.length} candidates, analysed card ${env.db.name(card)}, zone ${zone}`);
console.log("size\tsetup_ms\texplore_ms\tbranches\tcandidates\twasm_heap_MB\trss_MB\terrors");
for (const s of sizes) {
  const pool = s === "all" ? all : all.filter((_, i) => i % Math.max(1, Math.floor(all.length / +s)) === 0).slice(0, +s);
  const a = analyze(env, { card, home: "HAND", pool, zones: [zone] }, { timeoutMs: 600_000 });
  const cands = a.branches.flatMap((b) => b.interactions.filter((i) => i.role === "EFFECT").map((i) => Object.values(i.candidates).flat().length));
  console.log([pool.length, a.timing.setupMs.toFixed(0), a.timing.exploreMs.toFixed(0), a.timing.branches, cands.join("/"), heap(), (process.memoryUsage().rss / 2 ** 20).toFixed(0), a.errors.length].join("\t"));
}
