// Builds public/data/relations.json: forward analyses over the full catalogue, inverted for reverse lookups.
// Usage: npm run index [-- 32807846:DECK,83764718:GRAVE ...]   (default: the POC validation cards, natural source zone)
import { writeFileSync, readFileSync } from "node:fs";
import { nodeEngine } from "../src/node.ts";
import { buildRelationIndex, type RelationIndex, type SourceZone } from "../src/api.ts";

const DEFAULT = "32807846:DECK,2295440:DECK,81439173:DECK,83764718:GRAVE,67169062:GRAVE,48976825:REMOVED,67723438:DECK,8240199:DECK,58577036:DECK";
const pairs = (process.argv[2] ?? DEFAULT).split(",").map((p) => p.split(":")) as [string, SourceZone][];
const { env } = await nodeEngine();
const version = JSON.parse(readFileSync(new URL("../public/data/version.json", import.meta.url), "utf8"));
const t0 = performance.now();
// shortcut: one source zone per card; source ALL hung in a HAND batch (see docs/REPORT.md), so zones are listed explicitly
const idx: RelationIndex = { version, analysed: [], relations: {} };
for (const [id, zone] of pairs) {
  const t = performance.now();
  const part = buildRelationIndex(env, [+id], { source: zone, timeoutMs: 300_000 });
  if (!idx.analysed.includes(+id)) idx.analysed.push(+id);
  for (const [k, v] of Object.entries(part.relations)) (idx.relations[k] ??= []).push(...v);
  console.log(`  ${env.db.name(+id)} ${zone}: ${((performance.now() - t) / 1000).toFixed(1)} s`);
}
writeFileSync(new URL("../public/data/relations.json", import.meta.url), JSON.stringify(idx));
const count = Object.values(idx.relations).reduce((a, r) => a + r.length, 0);
console.log(`${idx.analysed.length} cards analysed, ${Object.keys(idx.relations).length} target cards, ${count} relations, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
