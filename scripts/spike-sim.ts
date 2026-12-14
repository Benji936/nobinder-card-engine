// Combo simulator smoke run: universal Deck, a Snake-Eye hand, answers chosen by a tiny script. Prints timings.
// node --experimental-strip-types --no-warnings scripts/spike-sim.ts [copies=1] [shifter]
import { nodeEngine } from "../src/node.ts";
import { catalogueFor } from "../src/api.ts";
import { SimSession, type SimSetup, type Answer } from "../src/engine/session.ts";

const copies = Number(process.argv[2] ?? 1) as 1 | 3;
const noExtra = process.argv.includes("noextra");
const extraArg = process.argv.find((a) => a.startsWith("extra="));
const extraN = extraArg ? Number(extraArg.slice(6)) : null;
const shifter = process.argv.includes("shifter");
const { env } = await nodeEngine();
const setup: SimSetup = {
  seed: 1, hand: [9674034, 80845034, 60764609, 24224830, 89023486], field: [], grave: [], banished: [],
  opponent: { field: [], activate: shifter ? [91800273] : [] }, main: { mode: "universal", copies }, extra: noExtra ? { mode: "list", cards: [] } : extraN != null ? { mode: "list", cards: catalogueFor(env, "EXTRA").slice(0, extraN) } : process.argv.includes("example") ? { mode: "list", cards: [58071334, 2463794, 49867899, 46640168, 82135803, 2772337, 65741786, 29301450, 86066372] } : { mode: "all" }, banlist: null, top: [],
};
const mem = () => Math.round(process.memoryUsage().rss / 1e6);
const t0 = performance.now();
const s = new SimSession(env, setup);
console.log(`create ${s.timing.createMs.toFixed(0)} ms, deck ${s.deckSize.main}/${s.deckSize.extra}, rss ${mem()} MB`);
const name = (c: number) => env.db.name(c);
const show = () => {
  const p = s.prompt!; const m = p.msg;
  const cards = (m.selects ?? m.select_cards ?? []).slice(0, 6).map((c: any) => name(c.code));
  const idle = p.kind === "SELECT_IDLECMD" ? `act=${m.activates.map((c: any) => name(c.code)).join(",")} ns=${m.summons.map((c: any) => name(c.code)).join(",")} ss=${m.special_summons.length}` : "";
  console.log(`  [${s.steps.length}] ${p.kind} p${p.player}${p.opponent ? " (opp)" : ""} hint=${p.hint} src=${p.source && name(p.source)} ${idle} ${cards.length ? "cands=" + cards.join(",") + ` (${(m.selects ?? m.select_cards).length})` : ""} ${s.timing.lastStepMs.toFixed(0)}ms`);
};
const ev = () => s.steps.at(-1)!.events.map((e: any) => e.name + (e.code ? ":" + name(e.code) : e.card ? ":" + name(e.card) : "")).join(" ");
show(); console.log("   events:", s.steps[0].events.map((e: any) => e.name).join(" "));
// script: Normal Summon Ash; search Poplar; ...then just pick first options a few times
const plan: ((m: any) => Answer)[] = [
  (m) => ({ t: "idle", action: "summon", index: m.summons.findIndex((c: any) => c.code === 9674034) }),
];
for (let i = 0; i < Number(process.env.STEPS ?? 14) && s.prompt; i++) {
  const p = s.prompt, m = p.msg;
  let a: Answer;
  if (plan[i] && p.kind === "SELECT_IDLECMD") a = plan[i](m);
  else if (p.kind === "SELECT_CHAIN") a = { t: "index", index: m.selects.length ? 0 : null };
  else if (p.kind === "SELECT_CARD") { const j = m.selects.findIndex((c: any) => c.code === 90241276); a = { t: "indices", indices: [Math.max(0, j)] }; }
  else if (p.kind === "SELECT_IDLECMD") { const j = m.activates.findIndex((c: any) => c.code === 90241276); a = j >= 0 ? { t: "idle", action: "activate", index: j } : { t: "idle", action: "ep" }; }
  else a = { t: "auto" };
  const ok = s.answer(a);
  console.log(`  -> ${JSON.stringify(a)} ok=${ok} events: ${ev()}`);
  if (s.prompt) show();
}
const log = s.getLog();
const t1 = performance.now();
const r = new SimSession(env, setup); r.replay(log);
console.log(`replay of ${log.length} answers: ${(performance.now() - t1).toFixed(0)} ms, diverged=${JSON.stringify(r.diverged)}`);
const b = s.board(); console.log("board p0 monsters", b.players[0].monsters.filter(Boolean).map((c: any) => name(c.code)), "hand", b.players[0].hand.map((c: any) => name(c.code)), "gy", b.players[0].grave.length, "banished", b.players[0].banished.map((c: any) => name(c.code)));
console.log(`total ${(performance.now() - t0).toFixed(0)} ms, rss ${mem()} MB`);
