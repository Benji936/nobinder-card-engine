/// <reference lib="webworker" />
// Combo simulator worker: owns one live SimSession (and a warm spare for undo). Same-origin only, used by sim.html.
import wasmUrl from "ocgcore-wasm/lib/ocgcore.sync.wasm?url";
import { CardDB, loadEngine, type EngineEnv } from "../engine/core.ts";
import { SimSession, type Answer, type SimSetup } from "../engine/session.ts";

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

self.onmessage = async (ev: MessageEvent) => {
  const { id, op, setup, answer, log } = ev.data as { id: number; op: "start" | "answer" | "replay"; setup?: SimSetup; answer?: Answer; log?: { answer: Answer; sig: string }[] };
  const t0 = performance.now();
  try {
    env ??= await ready;
    let ok = true;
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
