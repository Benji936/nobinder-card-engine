// Query benchmark over the full catalogue (Node, measured). Writes benchmarks/results/queries.md.
// Run: node --experimental-strip-types --no-warnings benchmarks/queries.ts
import { writeFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { nodeEngine } from "../src/node.ts";
import { analyzeCard, type SourceZone } from "../src/api.ts";
import { possibleSummons } from "../src/engine/summons.ts";
import { OcgCoreInternal } from "ocgcore-wasm";

const t0 = performance.now();
const { env, timing } = await nodeEngine();
const heap = () => ((env.core as any)[OcgCoreInternal].module.HEAP8.length / 2 ** 20).toFixed(0);
const size = (p: string) => (statSync(p).size / 2 ** 20).toFixed(2);
const wasm = createRequire(import.meta.url).resolve("ocgcore-wasm/lib/ocgcore.sync.wasm");
const lines = [
  `# Query benchmark (${new Date().toISOString().slice(0, 10)}, Node ${process.version}, ${process.platform})`, "",
  "| Asset | Size |", "|---|---|",
  `| ocgcore.sync.wasm | ${size(wasm)} MB |`, `| cards.json | ${size("public/data/cards.json")} MB |`, `| scripts.json | ${size("public/data/scripts.json")} MB (uncompressed) |`, "",
  `Load: JSON parse ${timing.dataMs.toFixed(0)} ms, wasm instantiate ${timing.wasmMs.toFixed(0)} ms, total ${(performance.now() - t0).toFixed(0)} ms.`, "",
  "| Card | Source | Time (ms) | Effects/steps | Matches per step | Complete | Wasm heap (MB) |", "|---|---|---|---|---|---|---|",
];
const cases: [number, SourceZone][] = [
  [32807846, "DECK"], [2295440, "DECK"], [81439173, "DECK"], [83764718, "GRAVE"], [67169062, "GRAVE"], [48976825, "REMOVED"],
  [67723438, "DECK"], [8240199, "DECK"], [58577036, "DECK"], [48130397, "EXTRA"], [46986414, "DECK"],
];
for (const [card, source] of cases) {
  const t = performance.now();
  const r = analyzeCard(env, card, { source, timeoutMs: 300_000 });
  lines.push(`| ${env.db.name(card)} | ${source} | ${(performance.now() - t).toFixed(0)} | ${r.effects.length} | ${r.effects.map((e) => e.matchingCardIds.length).join(" / ") || "—"} | ${r.complete ? "yes" : "no: " + r.incompleteReasons.join("; ").slice(0, 80)} | ${heap()} |`);
  console.log(lines.at(-1));
}
// repeated query, same process: no result cache in Node, measures engine reuse only
const t = performance.now();
analyzeCard(env, 32807846, { source: "DECK" });
lines.push("", `Second Reinforcement of the Army query in the same process: ${(performance.now() - t).toFixed(0)} ms.`, "");

lines.push("| Materials | Pool | Discover (ms) | Total with material replay of 10 (ms) | Results |", "|---|---|---|---|---|");
for (const mats of [[63977008, 69247929], [26082117, 25259669], [26082117, 25259669, 83011277], [97268402]]) {
  const r = possibleSummons(env, mats, { materials: true, maxResults: 10 });
  const by: Record<string, number> = {};
  r.results.forEach((x) => (by[x.method] = (by[x.method] ?? 0) + 1));
  lines.push(`| ${mats.map((m) => env.db.name(m)).join(" + ")} | ${r.poolSize} | ${r.timing.discoverMs.toFixed(0)} | ${r.timing.totalMs.toFixed(0)} | ${JSON.stringify(by)} |`);
  console.log(lines.at(-1));
}
writeFileSync(new URL("results/queries.md", import.meta.url), lines.join("\n") + "\n");
