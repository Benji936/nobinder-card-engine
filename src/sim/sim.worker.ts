/// <reference lib="webworker" />
// Combo simulator worker: owns one live SimSession (and a warm spare for undo). Same-origin only, used by sim.html.
import wasmUrl from "ocgcore-wasm/lib/ocgcore.sync.wasm?url";
import { CardDB, loadEngine, type EngineEnv } from "../engine/core.ts";
import { SimSession, type Answer, type LogEntry, type SimSetup } from "../engine/session.ts";
import { possibleSummons } from "../engine/summons.ts";

const DATA = `${import.meta.env.BASE_URL}data/`;
let env: EngineEnv | null = null;
let session: SimSession | null = null;
let spare: { key: string; s: SimSession } | null = null;

async function init(): Promise<EngineEnv> {
  const version = await (await fetch(`${DATA}version.json`, { cache: "no-cache" })).json();
  const cache = await caches.open(`nbce-${version.build}-${version["ocgcore-wasm"].slice(0, 12)}`);
  const json = async (url: string) => { let r = await cache.match(url); if (!r) { r = await fetch(url); await cache.put(url, r.clone()); } return r.json(); };
  const [rows, scripts, wasm] = await Promise.all([
    json(`${DATA}cards.json`), json(`${DATA}scripts.json`) as Promise<Record<string, string>>,
    (async () => { let r = await cache.match(wasmUrl); if (!r) { r = await fetch(wasmUrl); await cache.put(wasmUrl, r.clone()); } return r.arrayBuffer(); })(),
  ]);
  return loadEngine(wasm, new CardDB(rows), (n) => scripts[n] ?? null);
}
const ready = init();

const keyOf = (setup: SimSetup) => JSON.stringify(setup);

/** A fresh session at step 0: the spare if it matches, else built now. */
function fresh(setup: SimSetup): SimSession {
  if (spare && spare.key === keyOf(setup)) { const s = spare.s; spare = null; return s; }
  return new SimSession(env!, setup);
}

function state(s: SimSession, ms: number) {
  return {
    prompt: s.prompt, ended: s.ended, diverged: s.diverged,
    steps: s.steps.map((st) => ({ answer: st.answer, prompt: st.prompt, events: st.events })),
    log: s.getLog(), board: s.board(), deckSize: s.deckSize, errors: s.duel.errors.filter((e) => !e.startsWith("missing script")).slice(-5), // vanilla cards have no script
    timing: { ms: Math.round(ms), createMs: Math.round(s.timing.createMs), lastStepMs: Math.round(s.timing.lastStepMs) },
  };
}

/**
 * Effects that would use an Extra Deck monster the duel doesn't hold (Blue-Eyes Spirit Dragon: "Special Summon 1 LIGHT
 * Dragon Synchro from your Extra Deck"). Replays the log with every allowed Extra Deck monster pulled in on the last
 * answer, lists the activations the real prompt lacks (`have`), then starts each one to read the Extra Deck cards it
 * offers. Runs in a second worker: one replay per activation, a few seconds each.
 */
let mirror: { key: string; log: LogEntry[]; s: SimSession } | null = null;
const same = (a: LogEntry, b: LogEntry) => JSON.stringify([a.answer, a.adds, a.extra]) === JSON.stringify([b.answer, b.adds, b.extra]);

function extraEffects(env: EngineEnv, setup: SimSetup, log: LogEntry[], have: string[]) {
  const ban = setup.banlist;
  const mask = 0x4802000 | (setup.extra.mode === "list" && setup.extra.fusions ? 0 : 0x40); // Synchro/Xyz/Link (+ Fusion if not already in)
  const pool = [...env.db.rows.values()].filter((r) => !r[1] && r[3] & mask && (!ban || (ban[String(r[0])] ?? 3) > 0)).map((r) => r[0]);
  const k = (a: any) => `${a.code}|${a.description}`;
  const acts = (s: SimSession): any[] => (!s.prompt || s.prompt.opponent ? [] : s.prompt.kind === "SELECT_IDLECMD" ? s.prompt.msg.activates : s.prompt.kind === "SELECT_CHAIN" ? s.prompt.msg.selects : []);
  const last = log[log.length - 1], before = log.slice(0, -1);
  const build = (useMirror = false) => {
    let s: SimSession;
    if (useMirror && mirror && mirror.key === keyOf(setup) && mirror.log.length <= before.length && mirror.log.every((l, i) => same(l, before[i]))) {
      s = mirror.s; // the duel prepared after the last check: only the answers since then remain
      for (const l of before.slice(mirror.log.length)) s.answer(l.answer, l.adds, l.extra);
      mirror = null;
    } else { s = fresh(setup); s.replay(before); }
    s.answer(last.answer, last.adds, [...(last.extra ?? []), ...pool]);
    return s;
  };
  let s = build(true);
  const found = [...new Map(acts(s).filter((a) => !have.includes(k(a))).map((a) => [k(a), a])).values()];
  const out: { code: number; description: number; targets: number[] }[] = [];
  for (const [n, a] of found.slice(0, 3).entries()) {
    if (n) { s.destroy(); s = build(); }
    const i = acts(s).findIndex((x) => k(x) === k(a));
    if (i < 0) continue;
    s.answer(s.prompt!.kind === "SELECT_IDLECMD" ? { t: "idle", action: "activate", index: i } : { t: "index", index: i });
    const targets = new Set<number>();
    for (let step = 0; step < 15 && s.prompt && !targets.size; step++) {
      const m = s.prompt.msg;
      for (const arr of [m.selects, m.select_cards, m.unselect_cards]) for (const c of arr ?? []) if (c?.location === 64 && c.controller === 0) targets.add(c.code);
      if (!targets.size) s.answer({ t: "auto" });
    }
    if (targets.size) out.push({ code: a.code, description: a.description, targets: [...targets] });
  }
  s.destroy();
  return out;
}

self.onmessage = async (ev: MessageEvent) => {
  const { id, op, setup, answer, log, have } = ev.data as { id: number; op: "start" | "answer" | "replay" | "summons" | "fx"; setup?: SimSetup; answer?: Answer; log?: LogEntry[]; have?: string[] };
  const t0 = performance.now();
  try {
    env ??= await ready;
    let ok = true;
    if (op === "summons") {
      // every Synchro/Xyz/Link monster the current board could summon (Fusion Monsters are already in the duel), checked in a separate duel (the sim keeps a small Extra Deck for speed)
      if (!session) throw new Error("no session");
      const b = session.board(), P = b.players[0];
      const up = (c: any) => c && c.position & 0x5;
      const ban = session.setup.banlist;
      const pool = [...env.db.rows.values()].filter((r) => !r[1] && r[3] & 0x4802000 && (!ban || (ban[String(r[0])] ?? 3) > 0)).map((r) => r[0]);
      const r = possibleSummons(env, P.monsters.filter(up).slice(0, 5).map((c: any) => c.code), {
        pool, opponentField: b.players[1].monsters.filter(up).map((c: any) => c.code),
        spellTrap: P.spells.slice(0, 5).map((c: any, seq: number) => (up(c) ? { code: c.code, seq } : null)).filter(Boolean) as any,
        fieldSpell: up(P.spells[5]) ? P.spells[5].code : undefined,
        hand: P.hand.map((c: any) => c.code).filter((c: number) => !(env!.db.get(c)![3] & 1)),
        grave: P.grave.map((c: any) => c.code).filter((c: number) => !(env!.db.get(c)![3] & 1)),
      });
      postMessage({ id, ok: true, summons: r.results.map((x) => x.code), ms: Math.round(r.timing.totalMs) });
      return;
    }
    if (op === "fx") {
      postMessage({ id, ok: true, fx: extraEffects(env, setup!, log!, have!) });
      // most of a check is the replay: replay this log now, while the user reads the board, so the next check only plays the new answers
      setTimeout(() => { mirror?.s.destroy(); const s = new SimSession(env!, setup!); s.replay(log!); mirror = { key: keyOf(setup!), log: log!, s }; }, 50);
      return;
    }
    if (op === "start" || op === "replay") {
      session?.destroy();
      session = fresh(setup!);
      if (op === "replay") session.replay(log ?? []);
    } else {
      if (!session) throw new Error("no session");
      ok = session.answer(answer!);
    }
    postMessage({ id, ok, state: state(session, performance.now() - t0) });
    // warm spare for the next undo/branch: built while the user reads the board
    if (!spare || spare.key !== keyOf(session.setup)) {
      setTimeout(() => { if (session && (!spare || spare.key !== keyOf(session.setup))) { spare?.s.destroy(); spare = { key: keyOf(session.setup), s: new SimSession(env!, session.setup) }; } }, 50);
    }
  } catch (e: any) {
    postMessage({ id, error: String(e?.message ?? e) });
  }
};
