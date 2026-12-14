// Ad-hoc: node --experimental-strip-types scripts/spike-summons.ts <id,id,...>
import { nodeEngine } from "../src/node.ts";
import { possibleSummons } from "../src/engine/summons.ts";

const ids = (process.argv[2] ?? "63977008,69247929").split(",").map(Number);
const { env } = await nodeEngine();
const r = possibleSummons(env, ids, { materials: true, maxResults: 8 });
console.log(ids.map((i) => env.db.name(i)), "pool", r.poolSize, "results", r.results.length, r.timing, r.incompleteReasons, r.errors.slice(0, 3));
for (const x of r.results.slice(0, 12)) console.log(" ", x.method, env.db.name(x.code), x.summoned ?? "", (x.materialsUsed ?? []).map((c) => env.db.name(c)).join(" + "));
