// Extra Deck summons check (extraSummons) at a few points of the Spirit Dragon combo, the way the fx worker runs it:
// node --experimental-strip-types --no-warnings scripts/time-summons.ts [answers…]
import { readFileSync } from "node:fs";
import { nodeEngine } from "../src/node.ts";
import { SimSession, promptSignature, type LogEntry, type SimSetup } from "../src/engine/session.ts";
import { extraSummons, stubProcedures } from "../src/engine/extrafx.ts";
import { History, heapOf } from "../src/engine/history.ts";
const { env } = await nodeEngine();
stubProcedures(env);
const ban = JSON.parse(readFileSync(new URL("../public/data/banlists.json", import.meta.url), "utf8")).find((b: any) => b.name === "2026.10 TCG").cards;
const setup: SimSetup = { seed: 74, hand: [8240199], field: [], grave: [], banished: [], opponent: { field: [], activate: [] }, main: { mode: "universal", copies: 3 }, extra: { mode: "list", cards: [58071334, 2463794, 49867899, 46640168, 82135803, 2772337, 65741786, 29301450, 86066372] }, banlist: ban, top: [] };
// the fixture has no signatures: record them on a first play
const raw = JSON.parse(readFileSync(new URL("./fixtures/spirit-dragon-log.json", import.meta.url), "utf8"));
const full: LogEntry[] = (() => { const s = new SimSession(env, setup); for (const e of raw) s.answer(e.answer, e.adds, e.extra); const l = s.getLog(); s.destroy(); return l; })();
let session: SimSession | null = null, history: History | null = null;
function goTo(L: LogEntry[]) { // as sim.worker.ts
  if (session && history) { const k = history.common(L); if (history.seek(session, k)) { session.replay(L, k, () => history!.answered(session!, true)); return session; } }
  session?.destroy(); session = new SimSession(env, setup); history = new History(heapOf(env)!, session);
  session.replay(L, 0, (n) => history!.answered(session!, n % 4 === 0 || n === L.length));
  return session;
}
const idle = full.map((e, i) => i).filter((i) => i && full[i].sig.startsWith("SELECT_IDLECMD"));
console.log("Main Phase points:", idle.join(" "));
const points = process.argv.slice(2).map(Number);
goTo(full); // warm, as the worker after the user played
for (const n of points.length ? points : [idle.at(-1)!, idle.at(-1)!, idle[Math.floor(idle.length / 2)], idle[0]]) {
  const log = full.slice(0, n);
  const t = performance.now();
  const r = extraSummons(env, setup, log, goTo);
  const sig = session!.prompt ? promptSignature(session!.prompt) : "";
  console.log(`${n} answers: ${Math.round(performance.now() - t)} ms, ${r.length} summonable, hash ${r.slice().sort().join(",").length}; duel back at ${session!.log.length} ${sig.slice(0, 30)}`);
}
