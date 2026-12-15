// Two Extra Deck effect checks in a row on a saved combo, the way the sim's fx worker runs them (own duel + History):
// node --experimental-strip-types scripts/time-fx-warm.ts <combo.json> <answers> [<answers> …]
import { readFileSync } from "node:fs";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type LogEntry } from "../src/engine/session.ts";
import { extraEffects, activations, fxKey, stubProcedures } from "../src/engine/extrafx.ts";
import { History, heapOf } from "../src/engine/history.ts";
const { env } = await nodeEngine();
stubProcedures(env);
const ban = JSON.parse(readFileSync(new URL("../public/data/banlists.json", import.meta.url), "utf8")).find((b: any) => b.name === "2026.10 TCG").cards;
const c = JSON.parse(readFileSync(process.argv[2], "utf8"));
const setup = { ...c.setup, banlist: ban };
let session: SimSession | null = null, history: History | null = null;
function goTo(L: LogEntry[]) { // as sim.worker.ts
  if (session && history) { const k = history.common(L); if (history.seek(session, k)) { session.replay(L, k, () => history!.answered(session!, true)); return session; } }
  session?.destroy(); session = new SimSession(env, setup); history = new History(heapOf(env)!, session);
  session.replay(L, 0, (n) => history!.answered(session!, n % 4 === 0 || n === L.length));
  return session;
}
for (const n of process.argv.slice(3).map(Number)) {
  const log = c.log.slice(0, n);
  let t = performance.now();
  const s = goTo(log); const have = activations(s).map(fxKey), kind = s.prompt!.kind;
  const tGo = performance.now() - t; t = performance.now();
  const fx = await extraEffects(env, setup, log, have, { at: (L) => goTo(L) }, kind);
  console.log(n, "move", Math.round(tGo), "ms; check", Math.round(performance.now() - t), "ms", kind, fx.map((f) => `${f.code}:${f.via}:${f.targets?.length}`).join(" "), "| duel back at", session!.log.length);
}
