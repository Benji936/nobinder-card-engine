// Check: a card put into the hand right after an answer is offered by the next idle prompt, and survives replay.
// node --experimental-strip-types --no-warnings scripts/probe-add.ts
import { nodeEngine } from "../src/node.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";
const { env } = await nodeEngine();
const setup: SimSetup = { seed: 1, hand: [9674034, 45663742], field: [], grave: [], banished: [], opponent: { field: [], activate: [] }, main: { mode: "list", cards: [90241276, 89023486] }, extra: { mode: "list", cards: [] }, banlist: null, top: [] };
const n = (c: number) => env.db.name(c);
const idle = (s: SimSession) => { const m = s.prompt!.msg; return `${s.prompt!.kind} ns=[${m.summons?.map((c: any) => n(c.code))}] sets=[${m.spell_sets?.map((c: any) => n(c.code))}] hand=[${s.board().players[0].hand.map((c: any) => n(c.code))}]`; };
const toIdle = (s: SimSession) => { while (s.prompt && s.prompt.kind !== "SELECT_IDLECMD") s.answer({ t: "auto" }); };
const s = new SimSession(env, setup);
toIdle(s); console.log("start (Ash + Oak):", idle(s));
s.answer({ t: "idle", action: "summon", index: 0 }); toIdle(s); console.log("after Ash summon:", idle(s));
const log = s.getLog();
log[log.length - 1].adds = [24224830]; // Called by the Grave rides on the last answer
const r = new SimSession(env, setup); r.replay(log); toIdle(r);
console.log("after replay with add:", idle(r), "diverged:", r.diverged);
const ok = r.prompt!.msg.spell_sets.some((c: any) => c.code === 24224830) && s.prompt!.msg.summons.length === 0 && r.steps.length === s.steps.length;
console.log(ok ? "PASS" : "FAIL"); process.exit(ok ? 0 : 1);
