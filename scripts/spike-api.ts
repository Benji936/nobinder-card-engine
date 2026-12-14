// Ad-hoc: node --experimental-strip-types scripts/spike-api.ts <cardId> [source]
import { nodeEngine } from "../src/node.ts";
import { analyzeCard } from "../src/api.ts";
const [card, source = "ALL"] = process.argv.slice(2);
const { env } = await nodeEngine();
const t = performance.now();
const r = analyzeCard(env, +card, { source: source as any, batchSize: process.env.BATCH ? +process.env.BATCH : undefined, timeoutMs: 300_000 });
console.log(env.db.name(+card), `${(performance.now() - t).toFixed(0)} ms`, "complete", r.complete, r.incompleteReasons.slice(0, 4), "errors", r.errors.slice(0, 2));
for (const e of r.effects) console.log(` b${e.branch} eff${e.effectIndex} ${e.trigger} opt[${e.options}] ${e.role} ${e.action} ${e.source.join("|")}->${e.destination} ${e.quantity.min}-${e.quantity.max} matches=${e.matchingCardIds.length} resolved=${e.resolved.map((m) => `${env.db.name(m.code)} ${m.from}>${m.to}`).join(",")} ${e.validation} ${e.limitations.join("; ")}`);
for (const u of r.unexploredEffects) console.log(` unexplored eff${u.effectIndex} ${u.validation}: ${u.reason}`);
