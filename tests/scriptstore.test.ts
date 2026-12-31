// Scripts fetched on demand (deck-only) must play exactly like the whole set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nodeEngine } from "../src/node.ts";
import { ScriptStore, scriptNames } from "../src/engine/scripts.ts";
import { SimSession, type SimSetup } from "../src/engine/session.ts";
import { EXTRA_TYPES, TYPE, type EngineEnv } from "../src/engine/core.ts";

const { env, scripts } = await nodeEngine();
const shared = Object.fromEntries(Object.entries(scripts).filter(([n]) => !/^c\d+\.lua$/.test(n)));
const storeEnv = (fetchOne = async (n: string) => scripts[n] ?? null) => {
  const store = new ScriptStore(shared, fetchOne);
  return { store, env: { ...env, scripts: store.read } as EngineEnv };
};
const setup = (main: number[], extra: number[], hand: number[], seed = 7): SimSetup => ({
  seed, hand, field: [], grave: [], banished: [], opponent: { field: [], activate: [] },
  main: { mode: "list", cards: main }, extra: { mode: "list", cards: extra }, banlist: null, top: [], deckOnly: true,
});

/** Plays the first thing offered, up to `n` answers. */
function play(e: EngineEnv, su: SimSetup, n: number) {
  const s = new SimSession(e, su);
  for (let i = 0; i < n && s.prompt; i++) {
    const m = s.prompt.msg, a = s.prompt.kind !== "SELECT_IDLECMD" ? null : m.activates.length ? "activate" : m.special_summons.length ? "spsummon" : m.summons.length ? "summon" : m.spell_sets.length ? "sset" : null;
    if (s.prompt.kind === "SELECT_IDLECMD" && !a) break;
    if (!s.answer(a ? { t: "idle", action: a, index: 0 } : { t: "auto" })) break;
  }
  const out = { log: s.getLog(), events: s.steps.map((x) => x.events), errors: s.duel.errors.filter((x) => !x.startsWith("missing script")) };
  s.destroy();
  return out;
}

test("decks play the same with their own scripts as with every script", async () => {
  const rows = [...env.db.rows.values()].filter((r) => !r[1] && !(r[3] & TYPE.TOKEN) && scripts[`c${r[0]}.lua`]);
  const main = rows.filter((r) => !(r[3] & EXTRA_TYPES)).map((r) => r[0]), extra = rows.filter((r) => r[3] & EXTRA_TYPES).map((r) => r[0]);
  let x = 42; const pick = (l: number[], n: number) => Array.from({ length: n }, () => l[(x = (x * 1103515245 + 12345) % 2147483648) % l.length]);
  let answers = 0;
  for (let i = 0; i < 25; i++) {
    const deck = pick(main, 40), su = setup(deck, pick(extra, 15), deck.slice(0, 8), i + 1), { store, env: e } = storeEnv();
    await store.need(scriptNames(env.db, su));
    const lazy = await store.settle(() => play(e, su, 20), () => {});
    assert.deepEqual(lazy, play(env, su, 20), `deck ${i}`);
    answers += lazy.log.length;
  }
  assert.ok(answers > 100, `only ${answers} answers played`);
});

test("a script another card loads is fetched when the engine asks for it", async () => {
  const code = Number(Object.keys(scripts).find((n) => /^c\d+\.lua$/.test(n) && scripts[n].includes('Duel.LoadCardScript("c980973.lua")'))!.slice(1, -4));
  const seen: string[] = [], su = setup(Array(3).fill(code), [], [code]);
  const { store, env: e } = storeEnv(async (n) => { seen.push(n); return scripts[n] ?? null; });
  await store.need(scriptNames(env.db, su));
  assert.ok(!seen.includes("c980973.lua"));
  let resets = 0;
  await store.settle(() => play(e, su, 1), () => { resets++; });
  assert.ok(seen.includes("c980973.lua"));
  assert.ok(resets > 0, "the duel that met the gap is thrown away");
});

test("a card with no script is fine; a failed download is an error, and is tried again", async () => {
  const none = new ScriptStore(shared, async () => null);
  await none.need(["c1.lua"]);
  assert.equal(none.read("c1.lua"), null);
  assert.equal(await none.settle(() => none.read("c1.lua"), () => assert.fail("nothing to fetch again")), null);
  let up = false; const flaky = new ScriptStore(shared, async () => { if (!up) throw new Error("offline"); return "ok"; });
  await assert.rejects(flaky.settle(() => flaky.read("c2.lua"), () => {}), /offline/);
  up = true;
  assert.equal(await flaky.settle(() => flaky.read("c2.lua"), () => {}), "ok");
});
