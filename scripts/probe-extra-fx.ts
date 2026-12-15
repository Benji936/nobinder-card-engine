// Check: effects that need Extra Deck monsters the duel doesn't hold are found, with their targets, and work once pulled in.
// node --experimental-strip-types --no-warnings scripts/probe-extra-fx.ts
import { readFileSync } from "node:fs";
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";
import { extraEffects, activations, fxKey } from "../src/engine/extrafx.ts";
const { env } = await nodeEngine();
const n = (c: number) => env.db.name(c);
const ban = JSON.parse(readFileSync(new URL("../public/data/banlists.json", import.meta.url), "utf8")).find((b: any) => b.name === "2026.10 TCG").cards;
const base = (o: Partial<SimSetup>): SimSetup => ({ seed: 1, hand: [], field: [], grave: [], banished: [], opponent: { field: [], activate: [] }, main: { mode: "universal", copies: 3 }, extra: { mode: "list", cards: [] }, banlist: ban, top: [], ...o });

const cases: { name: string; setup: SimSetup; log?: any[]; card: number; expect: number; partial?: boolean }[] = [
  { name: "Rank-Up-Magic Quick Chaos on Utopia (empty combo)", setup: base({ hand: [33252803], field: [{ code: 84013237, location: "MZONE", sequence: 2, position: "ATK" }] }), card: 33252803, expect: 0 },
  { name: "Quick Chaos with two Number Xyz: a choice before the Extra Deck pick", setup: base({ hand: [33252803], field: [{ code: 84013237, location: "MZONE", sequence: 1, position: "ATK" }, { code: 48739166, location: "MZONE", sequence: 2, position: "ATK" }] }), card: 33252803, expect: 0, partial: true },
  { name: "Instant Fusion, Fusions not in the duel (empty combo)", setup: base({ hand: [1845204] }), card: 1845204, expect: 0 },
  { name: "Nadir Servant: send from the Extra Deck as cost (empty combo)", setup: base({ hand: [1984618] }), card: 1984618, expect: 0 },
  { name: "Blue-Eyes Spirit Dragon mid-combo (37 answers)", setup: base({ seed: 74, hand: [8240199], extra: { mode: "list", cards: [58071334, 2463794, 49867899, 46640168, 82135803, 2772337, 65741786, 29301450, 86066372] } }),
    log: JSON.parse(readFileSync(new URL("./fixtures/spirit-dragon-log.json", import.meta.url), "utf8")), card: 59822133, expect: 40908371 },
];
let fails = 0;
for (const c of cases) {
  const t = performance.now();
  const real = new SimSession(env, c.setup);
  for (const l of c.log ?? []) real.answer(l.answer, l.adds, l.extra);
  const have = activations(real).map(fxKey);
  const fx = await extraEffects(env, c.setup, real.getLog(), have);
  const hit = fx.find((f) => f.code === c.card);
  // pull the targets in the way the UI does, then the effect must be offered by the real duel
  let offered = false;
  if (hit) {
    const pulled = c.expect ? [c.expect] : (hit.targets ?? []).slice(0, 1);
    const s2 = c.log?.length ? new SimSession(env, c.setup) : new SimSession(env, { ...c.setup, extra: { mode: "list", cards: [...(c.setup.extra as any).cards, ...pulled] } });
    const log = real.getLog(); if (log.length) log[log.length - 1].extra = [...(log.at(-1)!.extra ?? []), ...pulled];
    for (const l of log) s2.answer(l.answer, l.adds, l.extra);
    offered = activations(s2).some((a) => a.code === c.card);
  }
  const ok = !!hit && !!hit.partial === !!c.partial && (!c.expect || (hit.targets ?? []).includes(c.expect)) && offered;
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${c.name}: ${fx.map((f) => `${n(f.code)} → ${f.targets?.length} (${(f.targets ?? []).slice(0, 3).map(n).join(", ")})`).join("; ") || "nothing"}; offered after pull: ${offered}; ${Math.round(performance.now() - t)} ms`);
}
process.exit(fails ? 1 : 0);
