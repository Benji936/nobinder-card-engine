/// <reference lib="webworker" />
// Combo simulator worker: owns one live SimSession and its History (undo/back/add by restoring engine memory, see
// history.ts). A second instance runs the Extra Deck effect check (op "fx"). Same-origin only, used by sim.html.
import wasmUrl from "ocgcore-wasm/lib/ocgcore.sync.wasm?url";
import { CardDB, loadEngine, type EngineEnv } from "../engine/core.ts";
import { SimSession, type Answer, type LogEntry, type SimSetup } from "../engine/session.ts";
import { extraEffects, extraSummons, stubProcedures } from "../engine/extrafx.ts";
import { History, heapOf } from "../engine/history.ts";
import { remap, type Want } from "../engine/remap.ts";
import { fetchScript, loadScripts } from "../scripts-data.ts";
import { ScriptStore, scriptNames } from "../engine/scripts.ts";

const DATA = `${import.meta.env.BASE_URL}data/`;
let env: EngineEnv | null = null;
let session: SimSession | null = null;
let history: History | null = null, sessionKey = "";

let store: ScriptStore, loadAll: () => Promise<void>;

async function init(): Promise<EngineEnv> {
  const version = await (await fetch(`${DATA}version.json`, { cache: "no-cache" })).json();
  const name = `nbce-${version.build}-${version["ocgcore-wasm"].slice(0, 12)}`;
  const cache = await caches.open(name);
  // older card data is never read again
  void caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("nbce-") && k !== name).map((k) => caches.delete(k)))).catch(() => {});
  const get = async (url: string) => {
    let r = await cache.match(url);
    if (!r) { r = await fetch(url); if (!r.ok) throw new Error(`${url} didn't download (${r.status})`); await cache.put(url, r.clone()); }
    return r;
  };
  const json = async (url: string) => (await get(url)).json();
  const dir = version.scriptDir ? `${DATA}${version.scriptDir}/` : null; // only a build has the scripts one by one
  const [rows, shared, wasm] = await Promise.all([json(`${DATA}cards.json`), dir ? json(`${dir}shared.json`) : {}, get(wasmUrl).then((r) => r.arrayBuffer())]);
  store = new ScriptStore(shared, (n) => fetchScript(`${dir}${n}`));
  let all: Promise<void> | null = null;
  loadAll = () => (all ??= loadScripts(version, DATA, json).then((x) => store.fill(x)).catch((e) => { all = null; throw e; }));
  onlyDecks = !!dir;
  const env = await loadEngine(wasm, new CardDB(rows), store.read);
  stubProcedures(env); // only acts during an Extra Deck effect check: duels keep the reader they start with
  return env;
}
let onlyDecks = false;
const ready = init();
// a page that opens on every card says so in the worker's name: its scripts start downloading at once
if (self.name === "all") ready.then(() => loadAll()).catch(() => {}); // a failure is reported by the first request
/** The scripts a duel on this setup needs before it starts: the deck's own, or all of them. */
const scriptsFor = (setup: SimSetup) => (setup.deckOnly && onlyDecks ? store.need(scriptNames(env!.db, setup)) : loadAll());
/** Engine work, done again from a fresh duel when it needed a script that wasn't here yet. */
const settled = <T>(run: () => T) => store.settle(run, () => { session?.destroy(); session = null; history = null; sessionKey = ""; });

const keyOf = (setup: SimSetup) => JSON.stringify(setup);

const fresh = (setup: SimSetup) => new SimSession(env!, setup);

function state(s: SimSession, ms: number) {
  return {
    prompt: s.prompt, ended: s.ended, diverged: s.diverged,
    steps: s.steps.map((st) => ({ answer: st.answer, prompt: st.prompt, events: st.events, windows: st.windows })),
    log: s.getLog(), board: s.board(), hints: s.hints, deckSize: s.deckSize, errors: s.duel.errors.filter((e) => !e.startsWith("missing script")).slice(-5), // vanilla cards have no script
    timing: { ms: Math.round(ms), createMs: Math.round(s.timing.createMs), lastStepMs: Math.round(s.timing.lastStepMs) },
  };
}

// the check for effects that need Extra Deck monsters runs in a second instance of this worker (src/engine/extrafx.ts),
// on that instance's own duel and History: each check moves it to the log, then puts it back
let latestFx = 0;

self.onmessage = async (ev: MessageEvent) => {
  const { id, op, setup, answer, log, have, kind, rest } = ev.data as { id: number; op: "start" | "answer" | "replay" | "summons" | "fx" | "remap"; setup?: SimSetup; answer?: Answer; log?: LogEntry[]; have?: string[]; kind?: string; rest?: { answer: Answer; adds?: number[]; extra?: number[]; want: Want }[] };
  const t0 = performance.now();
  recordLast?.(); // a deferred History point goes first
  try {
    env ??= await ready;
    let ok = true;
    if (setup) await scriptsFor(setup);
    if (op === "summons") {
      // every Extra Deck monster the combo's duel could summon now: runs in the effect-check worker, on its own duel
      const summons = extraSummons(env, setup!, log!, (L) => { goTo(setup!, L); return session!; });
      postMessage({ id, ok: true, summons, ms: Math.round(performance.now() - t0) });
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
      const kept = await settled(() => {
        goTo(setup!, log ?? []);
        let n = 0;
        for (const e of rest!) {
          const a = session!.prompt && remap(session!.prompt, e.answer, e.want);
          if (!a || !session!.answer(a, e.adds, e.extra)) break;
          history?.answered(session!, true); n++;
        }
        return n;
      });
      postMessage({ id, ok, kept, state: state(session!, performance.now() - t0) });
      return;
    }
    if (op === "start" || op === "replay") {
      await settled(() => goTo(setup!, log ?? [], true));
      postMessage({ id, ok, state: state(session!, performance.now() - t0) });
      setTimeout(() => recordLast?.(), 0); // after the reply is delivered: off the user's wait (adding a card)
    } else {
      if (!session) throw new Error("no session");
      const at = session.setup, before = session.getLog();
      ok = await settled(() => { if (!session) goTo(at, before); return session!.answer(answer!); });
      postMessage({ id, ok, state: state(session!, performance.now() - t0) });
      if (ok) history?.answered(session!, true); // after the reply: off the user's wait
    }
  } catch (e: any) {
    postMessage({ id, error: String(e?.message ?? e) });
  }
};

/**
 * Move the live duel to `L` on `setup`: restore memory to the longest prefix already played, or rebuild.
 * `defer`: the History point of the last answer (~400 ms over a 150 MB heap) is left to `recordLast`, called after the reply.
 */
let recordLast: (() => void) | null = null;
function goTo(setup: SimSetup, L: LogEntry[], defer = false) {
  recordLast = null;
  const rec = (every: number) => (n: number) => {
    const s = session!, h = history;
    if (defer && n === L.length) recordLast = () => { recordLast = null; h?.answered(s, true); };
    else h?.answered(s, n % every === 0 || n >= L.length - 1);
  };
  const key = keyOf(setup);
  if (session && history && key === sessionKey) {
    // same setup: move the duel to the longest prefix it already played, then play only what differs
    const k = history.common(L);
    if (history.seek(session, k)) {
      session.diverged = null;
      session.replay(L, k, rec(1));
      return;
    }
    console.warn("History: the restored duel differs from the recorded one; rebuilding it");
  }
  session?.destroy(); history = null;
  session = fresh(setup); sessionKey = key;
  const heap = heapOf(env!);
  if (heap) history = new History(heap, session);
  // every 4th answer is recorded: a later seek plays at most 3 answers from the nearest one. The one before the last is
  // too: adding a card re-answers the last answer from there
  session.replay(L, 0, rec(4));
}
