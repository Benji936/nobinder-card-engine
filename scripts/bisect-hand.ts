// Diagnostic: does analysing <card> with HAND pool slice [lo,hi) of the HAND catalogue finish? Prints "ok".
import { nodeEngine } from "../src/node.ts";
import { analyze } from "../src/engine/analyze.ts";
import { catalogueFor } from "../src/api.ts";
const [card, lo, hi] = process.argv.slice(2).map(Number);
const { env } = await nodeEngine();
analyze(env, { card, home: "HAND", pool: catalogueFor(env, "HAND").slice(lo, hi), zones: ["HAND"] }, { maxBranches: 1 });
console.log("ok");
