/// <reference lib="webworker" />
// Combo simulator worker: owns one live SimSession and its History (undo/back/add by restoring engine memory, see
// history.ts). A second instance runs the Extra Deck effect check (op "fx"). Same-origin only, used by sim.html.
import wasmUrl from "ocgcore-wasm/lib/ocgcore.sync.wasm?url";
import { CardDB, loadEngine, type EngineEnv } from "../engine/core.ts";
import { SimSession, type Answer, type LogEntry, type SimSetup } from "../engine/session.ts";
import { possibleSummons } from "../engine/summons.ts";
import { extraEffects, stubProcedures } from "../engine/extrafx.ts";
import { History, heapOf } from "../engine/history.ts";
import { remap, type Want } from "../engine/remap.ts";

const DATA = `${import.meta.env.BASE_URL}data/`;
let env: EngineEnv | null = null;
let session: SimSession | null = null;
let history: History | null = null, sessionKey = "";

async function init(): Promise<EngineEnv> {
  const version = await (await fetch(`${DATA}version.json`, { cache: "no-cache" })).json();
  const cache = await caches.open(`nbce-${version.build}-${version["ocgcore-wasm"].slice(0, 12)}`);
  const json = async (url: string) => { let r = await cache.match(url); if (!r) { r = await fetch(url); await cache.put(url, r.clone()); } return r.json(); };
  const [rows, scripts, wasm] = await Promise.all([
    json(`${DATA}cards.json`), json(`${DATA}scripts.json`) as Promise<Record<string, string>>,
    (async () => { let r = await cache.match(wasmUrl); if (!r) { r = await fetch(wasmUrl); await cache.put(wasmUrl, r.clone()); } return r.arrayBuffer(); })(),
  ]);
  const env = await loadEngine(wasm, new CardDB(rows), (n) => scripts[n] ?? null);
  stubProcedures(env); // only acts during an Extra Deck effect check: duels keep the reader they start with
  return env;
}
const ready = init();

const keyOf = (setup: SimSetup) => JSON.stringify(setup);

const fresh = (setup: SimSetup) => new SimSession(env!, setup);

function state(s: SimSession, ms: number) {
  return {
    prompt: s.prompt, ended: s.ended, diverged: s.diverged,
    steps: s.steps.map((st) => ({ answer: st.answer, prompt: st.prompt, events: st.events })),
    log: s.getLog(), board: s.board(), deckSize: s.deckSize, errors: s.duel.errors.filter((e) => !e.startsWith("missing script")).slice(-5), // vanilla cards have no script
    timing: { ms: Math.round(ms), createMs: Math.round(s.timing.createMs), lastStepMs: Math.round(s.timing.lastStepMs) },
  };
}

// the check for effects that need Extra Deck monsters runs in a second instance of this worker (src/engine/extrafx.ts),
// on that instance's own duel and History: each check moves it to the log, then puts it back
let latestFx = 0;

self.onmessage = async (ev: MessageEvent) => {
  const { id, op, setup, answer, log, have, kind, rest, board } = ev.data as { board?: any; id: number; op: "start" | "answer" | "replay" | "summons" | "fx" | "remap"; setup?: SimSetup; answer?: Answer; log?: LogEntry[]; have?: string[]; kind?: string; rest?: { answer: Answer; adds?: number[]; extra?: number[]; want: Want }[] };
  const t0 = performance.now();
  try {
    env ??= await ready;
    let ok = true;
    if (op === "summons") {
      // every Synchro/Xyz/Link monster the current board could summon (Fusion Monsters are already in the duel), checked in a separate duel (the sim keeps a small Extra Deck for speed)
      // runs in the effect-check worker with the board sent along, so the duel being played never waits for it
      if (!board && !session) throw new Error("no session");
      const b = board ?? session!.board(), P = b.players[0];
      const up = (c: any) => c && c.position & 0x5;
      const ban = setup?.banlist ?? session?.setup.banlist;
      const pool = [...env.db.rows.values()].filter((r) => !r[1] && r[3] & 0x4802000 && (!ban || (ban[String(r[0])] ?? 3) > 0)).map((r) => r[0]);
      // the check builds a duel in the same wasm memory: put the memory back after it, the History relies on it
      const heap = heapOf(env), before = history && heap ? heap().slice() : null;
      const r = possibleSummons(env, P.monsters.filter(up).slice(0, 5).map((c: any) => c.code), {
        pool, opponentField: b.players[1].monsters.filter(up).map((c: any) => c.code),
        spellTrap: P.spells.slice(0, 5).map((c: any, seq: number) => (up(c) ? { code: c.code, seq } : null)).filter(Boolean) as any,
        fieldSpell: up(P.spells[5]) ? P.spells[5].code : undefined,
        hand: P.hand.map((c: any) => c.code).filter((c: number) => !(env!.db.get(c)![3] & 1)),
        grave: P.grave.map((c: any) => c.code).filter((c: number) => !(env!.db.get(c)![3] & 1)),
      });
      if (before) heap!().set(before);
      postMessage({ id, ok: true, summons: r.results.map((x) => x.code), ms: Math.round(r.timing.totalMs) });
      return;
    }
    if (op === "fx") {
      // a newer request supersedes this one between activations; the main thread no longer kills the worker
      latestFx = id;
      const fx = await extraEffects(env, setup!, log!, have!, {
        at: (L) => { goTo(setup!, L); return session!; },
        progress: (f) => { if (latestFx === id) postMessage({ id, partial: true, fx: f }); },
        stale: () => latestFx !== id,
        yieldEvery: () => new Promise((r) => setTimeout(r, 0)),
      }, kind);
      if (latestFx !== id) return;
      postMessage({ id, ok: true, fx });
      return;
    }
    if (op === "remap") {
      // a step was removed: go to the answers before it, then play the later ones matched by the card they chose
      goTo(setup!, log ?? []);
      let kept = 0;
      for (const e of rest!) {
        const a = session!.prompt && remap(session!.prompt, e.answer, e.want);
        if (!a || !session!.answer(a, e.adds, e.extra)) break;
        history?.answered(session!, true); kept++;
      }
      postMessage({ id, ok, kept, state: state(session!, performance.now() - t0) });
      return;
    }
    if (op === "start" || op === "replay") {
      goTo(setup!, log ?? []);
      postMessage({ id, ok, state: state(session!, performance.now() - t0) });
    } else {
      if (!session) throw new Error("no session");
      ok = session.answer(answer!);
      postMessage({ id, ok, state: state(session, performance.now() - t0) });
      if (ok) history?.answered(session, true); // after the reply: off the user's wait
    }
  } catch (e: any) {
    postMessage({ id, error: String(e?.message ?? e) });
  }
};

/** Move the live duel to `L` on `setup`: restore memory to the longest prefix already played, or rebuild. */
function goTo(setup: SimSetup, L: LogEntry[]) {
  const key = keyOf(setup);
  if (session && history && key === sessionKey) {
    // same setup: move the duel to the longest prefix it already played, then play only what differs
    const k = history.common(L);
    if (history.seek(session, k)) {
      session.diverged = null;
      session.replay(L, k, () => history!.answered(session!, true));
      return;
    }
    console.warn("History: the restored duel differs from the recorded one; rebuilding it");
  }
  session?.destroy(); history = null;
  session = fresh(setup); sessionKey = key;
  const heap = heapOf(env!);
  if (heap) history = new History(heap, session);
  // every 4th answer is recorded: a later seek plays at most 3 answers from the nearest one
  session.replay(L, 0, (n) => history?.answered(session!, n % 4 === 0 || n === L.length));
}
