// Headless player: drives a Duel, records every selection the engine offers, and answers it.
import { OcgMessageType as M, OcgResponseType as R, OcgHintType, SelectIdleCMDAction as Idle } from "ocgcore-wasm";
import type { OcgMessage, OcgResponse } from "ocgcore-wasm";
import type { Duel } from "./core.ts";

/** Where in the chain lifecycle a selection happened. */
export type Phase = "IDLE" | "ACTIVATION" | "RESOLUTION" | "PROCEDURE";

export interface SelectionRecord {
  kind: string; // OcgMessageType name, e.g. SELECT_CARD
  phase: Phase;
  /** Last HINT_SELECTMSG value (e.g. 506 = add to hand), the engine's own label for this prompt. */
  hint: number | null;
  /** Code of the card whose activation/resolution/procedure asked for this selection. */
  source: number | null;
  min?: number;
  max?: number;
  /** Index in RunResult.messages where this prompt was answered (messages after it are its consequences). */
  at: number;
  candidates: { code: number; controller: number; location: number; sequence: number }[];
  chosen?: number[];
}

/** A strategy picks the response; return undefined to fall back to the default answer. */
export type Strategy = (msg: OcgMessage, ctx: { phase: Phase; hint: number | null; log: SelectionRecord[] }) => OcgResponse | undefined | "STOP";

const SELECT_TYPES = new Set<number>([
  M.SELECT_BATTLECMD, M.SELECT_IDLECMD, M.SELECT_EFFECTYN, M.SELECT_YESNO, M.SELECT_OPTION, M.SELECT_CARD,
  M.SELECT_CHAIN, M.SELECT_PLACE, M.SELECT_POSITION, M.SELECT_TRIBUTE, M.SELECT_COUNTER, M.SELECT_SUM,
  M.SELECT_DISFIELD, M.SORT_CARD, M.SORT_CHAIN, M.SELECT_UNSELECT_CARD, M.ANNOUNCE_RACE, M.ANNOUNCE_ATTRIB,
  M.ANNOUNCE_CARD, M.ANNOUNCE_NUMBER, M.ROCK_PAPER_SCISSORS,
]);

const firstFreePlaces = (player: number, mask: number, count: number) => {
  const places = [];
  for (let bit = 0; bit < 32 && places.length < count; bit++) {
    if (mask & (1 << bit)) continue; // set bit = unavailable zone
    const p = bit < 16 ? player : 1 - player;
    const b = bit % 16;
    if (b < 7) places.push({ player: p, location: 0x04, sequence: b });
    else if (b >= 8 && b < 13) places.push({ player: p, location: 0x08, sequence: b - 8 });
    else if (b === 13) places.push({ player: p, location: 0x100, sequence: 0 });
    else if (b >= 14) places.push({ player: p, location: 0x200, sequence: b - 14 });
  }
  return places;
};

/** A legal, minimal answer for every prompt: decline optional things, take the first valid option otherwise. */
export function defaultResponse(msg: any): OcgResponse {
  switch (msg.type) {
    case M.SELECT_IDLECMD: return { type: R.SELECT_IDLECMD, action: msg.to_ep ? Idle.TO_EP : Idle.TO_BP, index: null } as any;
    case M.SELECT_BATTLECMD: return { type: R.SELECT_BATTLECMD, action: 3, index: null } as any; // TO_EP
    case M.SELECT_EFFECTYN: return { type: R.SELECT_EFFECTYN, yes: true } as any;
    case M.SELECT_YESNO: return { type: R.SELECT_YESNO, yes: true } as any;
    case M.SELECT_OPTION: return { type: R.SELECT_OPTION, index: 0 } as any;
    case M.SELECT_CARD: return { type: R.SELECT_CARD, indicies: [...Array(Math.max(msg.min, 1)).keys()] } as any;
    case M.SELECT_TRIBUTE: return { type: R.SELECT_TRIBUTE, indicies: [...Array(Math.max(msg.min, 1)).keys()] } as any;
    case M.SELECT_CHAIN: return { type: R.SELECT_CHAIN, index: msg.forced ? 0 : null } as any;
    case M.SELECT_PLACE:
    case M.SELECT_DISFIELD: return { type: msg.type === M.SELECT_PLACE ? R.SELECT_PLACE : R.SELECT_DISFIELD, places: firstFreePlaces(msg.player, msg.field_mask, msg.count) } as any;
    case M.SELECT_POSITION: return { type: R.SELECT_POSITION, position: msg.positions & -msg.positions } as any;
    case M.SELECT_UNSELECT_CARD: return { type: R.SELECT_UNSELECT_CARD, index: msg.can_finish ? null : 0 } as any;
    case M.SELECT_SUM: return { type: R.SELECT_SUM, indicies: sumPick(msg) } as any;
    case M.SELECT_COUNTER: return { type: R.SELECT_COUNTER, counters: countersPick(msg) } as any;
    case M.SORT_CARD: case M.SORT_CHAIN: return { type: R.SORT_CARD, order: null } as any;
    case M.ANNOUNCE_RACE: return { type: R.ANNOUNCE_RACE, races: [lowBitBig(msg.available)] } as any;
    case M.ANNOUNCE_ATTRIB: return { type: R.ANNOUNCE_ATTRIB, attributes: [msg.available & -msg.available] } as any;
    case M.ANNOUNCE_NUMBER: return { type: R.ANNOUNCE_NUMBER, value: 0 } as any;
    case M.ANNOUNCE_CARD: return { type: R.ANNOUNCE_CARD, card: 89631139 } as any; // any real card code
    case M.ROCK_PAPER_SCISSORS: return { type: R.ROCK_PAPER_SCISSORS, value: 1 } as any;
  }
  throw new Error(`no default response for message ${msg.type}`);
}

const lowBitBig = (v: bigint) => v & -v;

// SELECT_SUM: smallest prefix of selects (after must-cards) whose amounts reach the target exactly.
// shortcut: greedy subset search over at most 2^12 subsets, enough for POC scenarios.
function sumPick(msg: any): number[] {
  const must = msg.selects_must.reduce((a: number, c: any) => a + (c.amount & 0xffff), 0);
  const n = Math.min(msg.selects.length, 12);
  for (let mask = 1; mask < 1 << n; mask++) {
    let s = must; const idx: number[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) { s += msg.selects[i].amount & 0xffff; idx.push(i); }
    if (msg.select_max ? s >= msg.amount : s === msg.amount) return idx;
  }
  return [0];
}

function countersPick(msg: any): number[] {
  let left = msg.count;
  return msg.cards.map((c: any) => { const t = Math.min(left, c.count); left -= t; return t; });
}

export interface RunResult {
  selections: SelectionRecord[];
  messages: OcgMessage[];
  stopped: "STRATEGY" | "END" | "LIMIT";
  responses: number;
}

/**
 * Run the duel, letting `strategy` answer prompts. Stops when the strategy returns "STOP", the duel ends, or after maxResponses.
 * Each selection is tagged with the lifecycle phase and the card whose chain link is being activated or resolved.
 */
export function run(duel: Duel, strategy: Strategy, maxResponses = 200): RunResult {
  const selections: SelectionRecord[] = [];
  const all: OcgMessage[] = [];
  let phase: Phase = "IDLE";
  let hint: number | null = null;
  const chain: number[] = [];
  let source: number | null = null;
  let last: any = null;
  for (let responses = 0; responses < maxResponses; responses++) {
    const tp = performance.now();
    const { status, messages } = duel.process();
    if (globalThis.process?.env?.NBP_TRACE) console.error("process ms", (performance.now() - tp).toFixed(0));
    let prompt: any = null;
    for (const m of messages as any[]) {
      all.push(m);
      if (m.type === M.HINT && m.hint_type === OcgHintType.SELECTMSG) hint = Number(m.hint);
      else if (m.type === M.CHAINING) { phase = "ACTIVATION"; chain.push(m.code); source = m.code; }
      else if (m.type === M.CHAIN_SOLVING) { phase = "RESOLUTION"; source = chain[m.chain_size - 1] ?? null; }
      else if (m.type === M.CHAIN_END) { phase = "IDLE"; chain.length = 0; source = null; }
      if (SELECT_TYPES.has(m.type)) prompt = m;
    }
    if (status === 0) return { selections, messages: all, stopped: "END", responses };
    if (!prompt && (messages as any[]).some((m) => m.type === M.RETRY)) {
      throw new Error(`engine rejected our answer (MSG_RETRY) to prompt ${last?.prompt.type}: ${JSON.stringify(last?.resp, (_, v) => typeof v === "bigint" ? v.toString() : v)} prompt=${JSON.stringify(last?.prompt, (_, v) => typeof v === "bigint" ? v.toString() : v).slice(0, 400)}`);
    }
    if (!prompt) throw new Error(`engine waiting without a selection prompt; last messages: ${(messages as any[]).slice(-3).map((m) => m.type).join(",")}`);

    if (globalThis.process?.env?.NBP_TRACE) console.error("prompt", prompt.type, phase, "cands", (prompt.selects ?? prompt.select_cards ?? prompt.cards ?? []).length);
    const cands = prompt.selects ?? prompt.select_cards ?? prompt.cards;
    const rec: SelectionRecord = {
      kind: Object.keys(M).find((k) => (M as any)[k] === prompt.type) ?? String(prompt.type),
      phase, hint, source, at: all.length, min: prompt.min, max: prompt.max,
      candidates: Array.isArray(cands) ? cands.map((c: any) => ({ code: c.code, controller: c.controller, location: c.location, sequence: c.sequence })) : [],
    };
    if (prompt.type === M.SELECT_SUM) rec.candidates.unshift(...prompt.selects_must.map((c: any) => ({ code: c.code, controller: c.controller, location: c.location, sequence: c.sequence })));
    if (prompt.type !== M.SELECT_CHAIN || rec.candidates.length) selections.push(rec);
    const r = strategy(prompt, { phase, hint, log: selections });
    if (r === "STOP") return { selections, messages: all, stopped: "STRATEGY", responses };
    const resp: any = r ?? defaultResponse(prompt);
    if (resp.indicies) rec.chosen = resp.indicies;
    else if (typeof resp.index === "number") rec.chosen = [resp.index];
    duel.respond(resp);
    last = { prompt, resp };
    if (prompt.type === M.SELECT_IDLECMD) {
      // costs/targets of an activation are chosen before MSG_CHAINING; summon procedures never chain
      phase = resp.action === Idle.SELECT_ACTIVATE ? "ACTIVATION" : resp.action <= Idle.SELECT_SPECIAL_SUMMON ? "PROCEDURE" : "IDLE";
      source = phase === "IDLE" ? null : (resp.action === Idle.SELECT_ACTIVATE ? prompt.activates : resp.action === Idle.SELECT_SUMMON ? prompt.summons : prompt.special_summons)[resp.index]?.code ?? null;
    }
    hint = null;
  }
  return { selections, messages: all, stopped: "LIMIT", responses: maxResponses };
}
