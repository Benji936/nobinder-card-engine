// Undo, going back to a step and adding a card without replaying the combo: the whole engine state (OCGCore + Lua)
// lives in the wasm linear memory, so a duel can be moved to any recorded answer by restoring memory.
//
// One full copy of the heap at the current recorded point (`copy`), and between consecutive recorded points a sparse
// XOR delta of the 32-bit words that changed (an answer changes 0-2 MB of the ~150 MB heap). XOR works both ways, so
// the same delta goes back (undo) and forward ("back to the latest step"). Points can be sparse: a seek lands on the
// nearest recorded point at or before the target and plays the few answers left.
//
// shortcut: reads the heap through ocgcore-wasm 0.1.7 internals (Symbol.for("OcgCoreInternal").module.HEAPU8); when
// that is missing `heapOf` returns null and the worker replays as before. Recheck on an ocgcore-wasm upgrade.
// The heap is shared by every duel of the env: only one duel may live in it while a History is in use.
import type { EngineEnv } from "./core.ts";
import type { LogEntry, SimSession, Step } from "./session.ts";

export function heapOf(env: EngineEnv): (() => Uint8Array) | null {
  const mod = (env.core as any)[Symbol.for("OcgCoreInternal")]?.module;
  return mod && mod.HEAPU8 instanceof Uint8Array ? () => mod.HEAPU8 as Uint8Array : null;
}

const words = (h: Uint8Array) => new Uint32Array(h.buffer, h.byteOffset, h.byteLength >>> 2);
function hash(s: string) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0; }
const boardHash = (s: SimSession) => hash(JSON.stringify(s.board()));
const sameEntry = (a: LogEntry, b: LogEntry) => JSON.stringify([a.answer, a.adds ?? null, a.extra ?? null]) === JSON.stringify([b.answer, b.adds ?? null, b.extra ?? null]);

/** Most answers change < 2 MB, but a Lua garbage collection can touch ~60 MB once: past this, the oldest points go (seeking before them rebuilds). */
const BUDGET = 300e6;

interface Point { at: number; js: ReturnType<SimSession["saveState"]>; board: number }

export class History {
  private heap: () => Uint8Array;
  private copy: Uint32Array;
  private points: Point[] = [];
  /** deltas[i] turns the heap at points[i] into the heap at points[i + 1] (and back). */
  private deltas: { idx: Uint32Array; xor: Uint32Array }[] = [];
  private cur = 0;
  /** The heap has moved past points[cur] by answers that were not recorded. */
  private dirty = false;
  /** Every answer of the line the points belong to, and its steps (steps[i] = after i answers). */
  trunkLog: LogEntry[] = [];
  trunkSteps: Step[] = [];

  constructor(heap: () => Uint8Array, s: SimSession) {
    this.heap = heap;
    this.copy = words(heap()).slice();
    this.points.push({ at: 0, js: s.saveState(), board: boardHash(s) });
    this.trunkLog = [...s.log]; this.trunkSteps = [...s.steps];
  }

  get at() { return this.points[this.cur].at; }

  /** Longest prefix of `log` the trunk already holds. */
  common(log: LogEntry[]) {
    let k = 0;
    while (k < log.length && k < this.trunkLog.length && sameEntry(log[k], this.trunkLog[k])) k++;
    return k;
  }

  /** After `s` answered: keep its line as the trunk, and optionally record the point it is at. */
  answered(s: SimSession, record: boolean) {
    this.trunkLog = [...s.log]; this.trunkSteps = [...s.steps];
    if (!record) { this.dirty = true; return; }
    // a new point after the current one: later points belonged to another line (or are re-made by this one)
    this.points.length = this.cur + 1; this.deltas.length = this.cur;
    const live = words(this.heap());
    let copy = this.copy;
    if (live.length > copy.length) { const grown = new Uint32Array(live.length); grown.set(copy); copy = grown; } // new memory counts as zeros
    const idx: number[] = [], xor: number[] = [];
    for (let i = 0; i < live.length; i++) if (live[i] !== copy[i]) { idx.push(i); xor.push(live[i] ^ copy[i]); copy[i] = live[i]; }
    this.copy = copy;
    this.deltas.push({ idx: Uint32Array.from(idx), xor: Uint32Array.from(xor) });
    this.points.push({ at: s.log.length, js: s.saveState(), board: boardHash(s) });
    this.cur++; this.dirty = false;
    while (this.size() > BUDGET && this.cur > 0 && this.points.length > 2) { this.points.shift(); this.deltas.shift(); this.cur--; }
  }

  /** Put the heap back to the current point after something else used it (a summons check, unrecorded answers). */
  resetHeap() { this.heap().set(new Uint8Array(this.copy.buffer, 0, Math.min(this.copy.byteLength, this.heap().byteLength))); this.dirty = false; }

  private apply(d: { idx: Uint32Array; xor: Uint32Array }) {
    const live = words(this.heap()), copy = this.copy;
    for (let i = 0; i < d.idx.length; i++) { const w = d.idx[i]; live[w] ^= d.xor[i]; copy[w] ^= d.xor[i]; }
  }

  /**
   * Move `s` to the trunk after `k` answers. Returns false when the restored engine does not match what was recorded
   * (then the caller rebuilds the duel from scratch).
   */
  seek(s: SimSession, k: number): boolean {
    if (k > this.trunkLog.length) return false;
    if (this.dirty) this.resetHeap();
    let target = -1;
    for (let i = 0; i < this.points.length; i++) if (this.points[i].at <= k) target = i;
    if (target < 0) return false; // before the oldest point kept
    while (this.cur > target) this.apply(this.deltas[--this.cur]);
    while (this.cur < target) this.apply(this.deltas[this.cur++]);
    const p = this.points[this.cur];
    s.loadState(p.js, this.trunkSteps.slice(0, p.at + 1), this.trunkLog.slice(0, p.at));
    if (boardHash(s) !== p.board) return false;
    // the few answers between that point and the target: played, not recorded (the next seek restores the copy first)
    const trunkLog = this.trunkLog, trunkSteps = this.trunkSteps;
    for (let i = p.at; i < k; i++) {
      s.answer(trunkLog[i].answer, trunkLog[i].adds, trunkLog[i].extra);
      this.dirty = true;
    }
    this.trunkLog = trunkLog; this.trunkSteps = trunkSteps; // seeking keeps the trunk: "back to the latest step" still works
    return true;
  }

  /** Bytes held by the deltas (the copy is one heap more). */
  size() { return this.deltas.reduce((n, d) => n + d.idx.byteLength * 2, 0); }
}
