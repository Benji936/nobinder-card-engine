// Check: moving a duel through its History (undo, back to latest, add a card, a summons check in between) gives the
// same prompt and board as replaying from scratch. node --experimental-strip-types --no-warnings scripts/probe-history.ts
import { readFileSync } from "node:fs";
import { nodeEngine } from "../src/node.ts";
import { SimSession, promptSignature, type LogEntry, type SimSetup } from "../src/engine/session.ts";
import { History, heapOf } from "../src/engine/history.ts";
import { possibleSummons } from "../src/engine/summons.ts";
const { env } = await nodeEngine();
const ban = JSON.parse(readFileSync(new URL("../public/data/banlists.json", import.meta.url), "utf8")).find((b: any) => b.name === "2026.10 TCG").cards;
const raw: LogEntry[] = JSON.parse(readFileSync(new URL("./fixtures/spirit-dragon-log.json", import.meta.url), "utf8"));
const setup: SimSetup = { seed: 74, hand: [8240199], field: [], grave: [], banished: [], opponent: { field: [], activate: [] }, main: { mode: "universal", copies: 3 }, extra: { mode: "list", cards: [58071334, 2463794, 49867899, 46640168, 82135803, 2772337, 65741786, 29301450, 86066372] }, banlist: ban, top: [] };
const heap = heapOf(env)!;
if (!heap) throw new Error("no heap access");

// the live duel, as the worker runs it
const s = new SimSession(env, setup);
const h = new History(heap, s);
let t = performance.now();
raw.forEach((l, i) => { s.answer(l.answer, l.adds, l.extra); h.answered(s, (i + 1) % 4 === 0 || i + 1 === raw.length); }); // the fixture has no signatures
const log = s.getLog(); // with signatures
console.log(`full replay + sparse record: ${Math.round(performance.now() - t)} ms`);

const truth = new Map<string, { sig: string; board: string }>(); // "fresh replay" results, computed once per log
function expected(L: LogEntry[]) {
  const k = JSON.stringify(L.map((l) => [l.answer, l.adds, l.extra]));
  if (!truth.has(k)) {
    // a fresh duel in the same heap would break the live one: build it, read, destroy, and put the heap back
    const before = heap().slice();
    const f = new SimSession(env, setup); f.replay(L);
    truth.set(k, { sig: f.prompt ? promptSignature(f.prompt) : "end", board: JSON.stringify(f.board()) });
    f.destroy(); heap().set(before);
  }
  return truth.get(k)!;
}
let fails = 0;
function go(name: string, L: LogEntry[]) {
  const t0 = performance.now();
  const k = h.common(L);
  const ok = h.seek(s, k);
  if (ok) { s.diverged = null; s.replay(L, k, () => h.answered(s, true)); }
  const ms = Math.round(performance.now() - t0);
  const e = expected(L);
  const got = { sig: s.prompt ? promptSignature(s.prompt) : "end", board: JSON.stringify(s.board()) };
  const pass = ok && got.sig === e.sig && got.board === e.board && s.log.length === L.length;
  if (!pass) fails++;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}: ${ms} ms (seek ok ${ok}, answers ${s.log.length}/${L.length})`);
}
go("undo 1", log.slice(0, -1));
go("undo 5 more", log.slice(0, -6));
go("forward 3", log.slice(0, -3));
go("back to latest", log);
const added = log.map((l) => ({ ...l })); added[added.length - 1] = { ...added.at(-1)!, adds: [14558127] }; // Ash Blossom into the hand
go("add a card on the last answer", added);
// a summons check uses the same heap: the worker puts it back
{ const before = heap().slice(); possibleSummons(env, [9674034, 48452496]); heap().set(before); }
go("after a summons check: undo 2", added.slice(0, -2));
go("view step 10", log.slice(0, 10));
go("back to the added line", added);
go("start", []);
go("whole line again", added);
console.log(`deltas: ${(h.size() / 1e6).toFixed(1)} MB`);
process.exit(fails ? 1 : 0);
