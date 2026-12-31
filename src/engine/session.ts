// Combo simulator session: one persistent duel that stops at every prompt the user must answer.
// The response log is the source of truth: undo, branching and crash recovery all rebuild the duel and replay it.
import { OcgMessageType as M, OcgResponseType as R, OcgHintType, OcgPlayerHintType, OcgDuelMode, OcgPosition as POS, SelectIdleCMDAction as Idle } from "ocgcore-wasm";
import type { OcgMessage, OcgResponse } from "ocgcore-wasm";
import { Duel, LOC, TYPE, type EngineEnv } from "./core.ts";
import { defaultResponse } from "./player.ts";
import { catalogueFor } from "../api.ts";
import { deckOnlyProblem } from "./deckonly.ts";

export type Pos = "ATK" | "DEF" | "SET";
export interface Placed { code: number; location: "MZONE" | "SZONE"; sequence: number; position: Pos }

export interface SimSetup {
  seed: number;
  hand: number[];
  field: Placed[];
  grave: number[];
  banished: number[];
  opponent: {
    /** Face-up (or set) cards on their field before the turn: floodgates. */
    field: Placed[];
    /** Cards they activate before your first action. Monsters/Spells go to their hand, Traps are Set. */
    activate: number[];
    /** Cards in their hand that they never use: the sim records where the engine would let them chain (the interruption map). */
    hand?: number[];
  };
  /** Main Deck: every Main Deck card (copies each, capped by the banlist) or a list (a real deck). */
  /** `region`: only cards released there (cards.json `ot`: 1 OCG, 2 TCG, 3 both), so a TCG format has no OCG-only card. */
  /** `refill`: the Deck starts with 1 copy each (~4x faster engine steps) and a copy goes to the bottom whenever one leaves,
   * up to `copies`; a single effect that takes two copies of one card at once only finds one. */
  main: { mode: "universal"; copies: 1 | 2 | 3; region?: "TCG" | "OCG"; refill?: boolean } | { mode: "list"; cards: number[] };
  /**
   * Extra Deck: every Extra Deck monster once, or a list. Every idle prompt evaluates every Extra card's summon
   * procedure: measured ~1.8 s per idle prompt with all 2,175 (×1), minutes with ×3 (scripts/spike-sim.ts).
   */
  /**
   * `fusions`: also every Fusion Monster the format allows. They cost almost nothing (few have a summon procedure,
   * so idle prompts barely notice them), and they make contact fusions and Fusion Spells work without a list.
   */
  extra: { mode: "all" } | { mode: "list"; cards: number[]; fusions?: boolean };
  /** code -> copies allowed (0, 1, 2). Unlisted cards: 3. Null = no banlist. */
  banlist: Record<string, number> | null;
  /** Codes to put on top of the Deck, first = top card. Turns Deck shuffling off for the whole duel. */
  top: number[];
  /** Only the deck's own copies can be used (deckonly.ts). The host decides it each time a combo opens. */
  deckOnly?: boolean;
}

/**
 * One answer in the log. `adds`: cards put into your hand right after this answer, before the engine goes on, so
 * the next prompt already offers them. They are not steps (the step strip hides them) but live in the log, so undo,
 * branches and saved combos replay them. (An invalid answer only gets RETRY: the core never rebuilds a prompt.)
 * `extra`: the same for Extra Deck monsters pulled in from the "summonable with this board" check.
 */
export interface LogEntry { answer: Answer; sig: string; adds?: number[]; extra?: number[] }

export interface CardRef { code: number; controller: number; location: number; sequence: number; position?: number; description?: number }

/** A prompt as the UI sees it: the raw engine message plus the context the engine gave around it. */
export interface Prompt {
  kind: string;
  player: number;
  /** Last HINT_SELECTMSG (the engine's own label for this prompt), or null. */
  hint: number | null;
  /** Card whose activation, resolution or summon procedure asked for this. */
  source: number | null;
  /** The raw message, bigint fields converted to numbers (descriptions are code << 20 | n, < 2^53). */
  msg: any;
  /** Set when the engine rejected the previous answer to this same prompt. */
  retry?: boolean;
  /** True while the opponent's pre-turn cards are being activated: the user answers in their name. */
  opponent?: boolean;
}

export interface Step {
  /** What the user answered (null for step 0, the turn start). */
  answer: Answer | null;
  /** The prompt it answered. */
  prompt: Prompt | null;
  /** Engine events produced after this answer, up to the next prompt. */
  events: any[];
  /** Opponent chain windows after this answer where the engine offered cards of `opponent.hand` (passed: nothing is used). */
  windows?: Window[];
}

/** One opponent chain window: the n-th of its step, the `opponent.hand` cards the engine offered, the chain link it would answer. */
export interface Window { n: number; codes: number[]; on: number | null }

/** UI answers. Mapped onto OcgResponse here so the UI never needs engine enums. */
export type Answer =
  | { t: "idle"; action: "summon" | "spsummon" | "repos" | "mset" | "sset" | "activate" | "bp" | "ep"; index?: number }
  | { t: "battle"; action: "ep" | "m2" }
  | { t: "yesno"; yes: boolean }
  | { t: "index"; index: number | null }
  | { t: "indices"; indices: number[] }
  | { t: "places"; places: { player: number; location: number; sequence: number }[] }
  | { t: "position"; position: number }
  | { t: "counters"; counters: number[] }
  | { t: "order"; order: number[] | null }
  | { t: "races"; races: number[] }
  | { t: "attributes"; attributes: number[] }
  | { t: "card"; code: number }
  | { t: "number"; index: number }
  | { t: "auto" };

const SELECT_TYPES = new Set<number>([
  M.SELECT_BATTLECMD, M.SELECT_IDLECMD, M.SELECT_EFFECTYN, M.SELECT_YESNO, M.SELECT_OPTION, M.SELECT_CARD,
  M.SELECT_CHAIN, M.SELECT_PLACE, M.SELECT_POSITION, M.SELECT_TRIBUTE, M.SELECT_COUNTER, M.SELECT_SUM,
  M.SELECT_DISFIELD, M.SORT_CARD, M.SORT_CHAIN, M.SELECT_UNSELECT_CARD, M.ANNOUNCE_RACE, M.ANNOUNCE_ATTRIB,
  M.ANNOUNCE_CARD, M.ANNOUNCE_NUMBER, M.ROCK_PAPER_SCISSORS,
]);
const EVENT_TYPES = new Set<number>([
  M.MOVE, M.SUMMONING, M.SPSUMMONING, M.FLIPSUMMONING, M.CHAINING, M.CHAIN_SOLVED, M.CHAIN_NEGATED, M.CHAIN_DISABLED,
  M.NEW_PHASE, M.NEW_TURN, M.DRAW, M.DAMAGE, M.RECOVER, M.PAY_LPCOST, M.SET, M.POS_CHANGE, M.CONFIRM_CARDS,
  M.TOSS_COIN, M.TOSS_DICE, M.SHUFFLE_DECK, M.ADD_COUNTER, M.REMOVE_COUNTER, M.EQUIP, M.WIN,
]);
const typeName = (t: number) => Object.keys(M).find((k) => (M as any)[k] === t) ?? String(t);

/** bigint → number, deep (descriptions fit: code << 20 | n < 2^53). Keeps messages postMessage- and JSON-friendly. */
export const plain = (v: any): any =>
  typeof v === "bigint" ? Number(v) : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v;

const POS_OF: Record<Pos, number> = { ATK: POS.FACEUP_ATTACK, DEF: POS.FACEUP_DEFENSE, SET: POS.FACEDOWN_DEFENSE };
const LOC_OF = { MZONE: LOC.MZONE, SZONE: LOC.SZONE } as const;
const DUEL_PSEUDO_SHUFFLE = 0x10;
/** Scripts that register a global effect or counter when their first copy is created (see SimSession.lateWatchers). */
const WATCHER = /GlobalCheck|global_check|AddCustomActivityCounter/;

/** Prompt identity for the replay check: type, player and the offered cards. */
export function promptSignature(p: Prompt): string {
  const m = p.msg;
  const cards = (m.selects ?? m.select_cards ?? m.cards ?? m.activates ?? []).map((c: any) => `${c.code}@${c.controller}.${c.location}.${c.sequence}`);
  const extra = m.type === M.SELECT_IDLECMD ? [m.summons, m.special_summons, m.pos_changes, m.monster_sets, m.spell_sets].map((l: any[]) => l.length).join("/") : "";
  return `${p.kind}|${p.player}|${cards.join(",")}|${extra}`;
}

export class SimSession {
  env: EngineEnv;
  setup: SimSetup;
  duel: Duel;
  prompt: Prompt | null = null;
  steps: Step[] = [];
  ended = false;
  /** Set when a replay met a prompt different from the one the log was recorded on. */
  diverged: { at: number; expected: string; got: string } | null = null;
  timing = { createMs: 0, lastStepMs: 0 };
  deckSize = { main: 0, extra: 0 };
  private pendingActivate: number[];
  private hint: number | null = null;
  private chain: number[] = [];
  private source: number | null = null;
  log: LogEntry[] = [];
  private turns = 0;
  /** Lingering effects the scripts announce on a player ("You cannot Special Summon from the Extra Deck, except…"): [player, description]. */
  hints: [number, number][] = [];

  constructor(env: EngineEnv, setup: SimSetup) {
    const problem = deckOnlyProblem(setup);
    if (problem) throw new Error(problem);
    this.env = env;
    this.setup = setup;
    this.pendingActivate = [...setup.opponent.activate];
    const t0 = performance.now();
    this.duel = new Duel(env, BigInt(setup.seed || 1), setup.top.length ? DUEL_PSEUDO_SHUFFLE : 0);
    this.build();
    this.duel.start();
    this.timing.createMs = performance.now() - t0;
    this.steps.push({ answer: null, prompt: null, events: [] });
    this.advance();
  }

  /** Copies allowed by the banlist, minus copies already placed in setup. */
  private allowed(code: number, used: Map<number, number>) {
    const ban = this.setup.banlist;
    const alias = this.env.db.get(code)?.[1] || code;
    const limit = ban ? (ban[String(code)] ?? ban[String(alias)] ?? 3) : 3;
    return Math.max(0, limit - (used.get(code) ?? 0));
  }

  private build() {
    const s = this.setup, d = this.duel;
    const used = new Map<number, number>();
    const use = (c: number) => used.set(c, (used.get(c) ?? 0) + 1);
    // player 0: board first (fixed zones), then hand, GY, banished
    for (const p of s.field) { d.add(p.code, LOC_OF[p.location], 0, POS_OF[p.position], p.sequence); use(p.code); }
    for (const c of s.hand) { d.add(c, LOC.HAND, 0); use(c); }
    for (const c of s.grave) { d.add(c, LOC.GRAVE, 0, POS.FACEUP_ATTACK); use(c); }
    for (const c of s.banished) { d.add(c, LOC.REMOVED, 0, POS.FACEUP_ATTACK); use(c); }

    // Deck. With `top`, shuffling is off and the Deck keeps insertion order: the last card added is the top card.
    const main: number[] = [], extra: number[] = [];
    // the format's region (set with the every-card Deck) also filters the every-monster Extra Deck
    const ot = s.main.mode === "universal" && s.main.region ? (s.main.region === "TCG" ? 2 : 1) : 3;
    if (s.main.mode === "universal") {
      if (s.main.refill) this.cap = new Map();
      for (const c of catalogueFor(this.env, "DECK")) if (this.env.db.get(c)![10] & ot) {
        const n = Math.min(s.main.copies, this.allowed(c, used));
        if (this.cap && n > 1) this.cap.set(c, n);
        for (let i = this.cap ? Math.min(n, 1) : n; i > 0; i--) main.push(c);
      }
    } else {
      // a real deck: the hand and board come out of it when it holds them
      main.push(...s.main.cards);
      for (const c of [...s.hand, ...s.field.map((p) => p.code), ...s.grave, ...s.banished]) { const i = main.indexOf(c); if (i >= 0) main.splice(i, 1); }
    }
    if (s.extra.mode === "all") {
      for (const c of catalogueFor(this.env, "EXTRA")) if (this.env.db.get(c)![10] & ot && this.allowed(c, used) > 0) extra.push(c);
    } else {
      extra.push(...s.extra.cards);
      for (const p of s.field) { const i = extra.indexOf(p.code); if (i >= 0) extra.splice(i, 1); }
      if (s.extra.fusions) for (const c of catalogueFor(this.env, "EXTRA")) if (this.env.db.get(c)![3] & TYPE.FUSION && !extra.includes(c) && this.allowed(c, used) > 0) extra.push(c);
    }
    const top = [...s.top];
    for (const c of top) { const i = main.indexOf(c); if (i >= 0) main.splice(i, 1); }
    for (const c of main) d.add(c, LOC.DECK, 0);
    for (const c of [...top].reverse()) d.add(c, LOC.DECK, 0);
    for (const c of extra) d.add(c, LOC.EXTRA, 0);
    this.deckSize = { main: main.length + top.length, extra: extra.length };

    // player 1: floodgates on the field, pre-turn cards in hand (Traps Set), a few inert cards in the Deck
    for (const p of s.opponent.field) d.add(p.code, LOC_OF[p.location], 1, POS_OF[p.position], p.sequence);
    let sz = 0;
    const takenS = new Set(s.opponent.field.filter((p) => p.location === "SZONE").map((p) => p.sequence));
    for (const c of s.opponent.activate) {
      const trap = ((this.env.db.get(c)?.[3] ?? 0) & 0x4) !== 0;
      if (trap) { while (takenS.has(sz)) sz++; d.add(c, LOC.SZONE, 1, POS.FACEDOWN_DEFENSE, sz); takenS.add(sz); }
      else d.add(c, LOC.HAND, 1);
    }
    // the hand is not shuffled and the opponent draws nothing on turn 1, so these leave your shuffles and draws alone
    for (const c of s.opponent.hand ?? []) d.add(c, LOC.HAND, 1);
    // Turn watchers: some scripts track the turn from the moment their first copy exists ("if a monster was Tributed
    // this turn", activity counters). A card brought in mid-duel (added to the hand, pulled into the Extra Deck) would
    // have missed what came before, so each card that could come in later and has one is here from the start: one copy
    // under the opponent's Deck (Extra Deck monsters: their Extra Deck). Added first, so the cards above stay on top.
    for (const c of this.lateWatchers(main, extra)) d.add(c, this.env.db.isExtra(c) ? LOC.EXTRA : LOC.DECK, 1);
    for (let i = 0; i < 5; i++) d.add(89631139, LOC.DECK, 1); // Blue-Eyes White Dragon: vanilla, never acts
  }

  /** Cards not in your Deck or Extra Deck from the start (so they could be brought in later) whose script registers a turn watcher. */
  private lateWatchers(main: number[], extra: number[]): number[] {
    if (this.setup.deckOnly) return []; // nothing can be brought in later
    const s = this.setup, have = new Set([...main, ...extra, ...s.hand, ...s.field.map((p) => p.code), ...s.grave, ...s.banished]);
    const zones = [...(s.main.mode === "list" ? ["DECK" as const] : []), ...(s.extra.mode === "list" ? ["EXTRA" as const] : [])];
    return zones.flatMap((z) => catalogueFor(this.env, z)).filter((c) => !have.has(c) && this.allowed(c, new Map()) > 0 && WATCHER.test(this.env.scripts(`c${c}.lua`) ?? ""));
  }

  /** Process until a prompt the user must answer (or the duel ends). Player-1 prompts are answered here. */
  private advance() {
    const t0 = performance.now();
    const step = this.steps[this.steps.length - 1];
    for (let guard = 0; guard < 500; guard++) {
      const { status, messages } = this.duel.process();
      let prompt: any = null, retry = false;
      for (const m of messages as any[]) {
        if (m.type === M.HINT && m.hint_type === OcgHintType.SELECTMSG) this.hint = Number(m.hint);
        else if (m.type === M.CHAINING) { this.chain.push(m.code); this.source = m.code; }
        else if (m.type === M.CHAIN_SOLVING) this.source = this.chain[m.chain_size - 1] ?? null;
        else if (m.type === M.CHAIN_END) { this.chain = []; this.source = null; }
        else if (m.type === M.RETRY) retry = true;
        else if (m.type === M.PLAYER_HINT) {
          const d = Number(m.description);
          if (m.player_hint === OcgPlayerHintType.DESC_ADD) this.hints = [...this.hints, [m.player, d]];
          else if (m.player_hint === OcgPlayerHintType.DESC_REMOVE) { const i = this.hints.findIndex(([p, x]) => p === m.player && x === d); if (i >= 0) this.hints = this.hints.filter((_, j) => j !== i); }
        }
        if (m.type === M.NEW_TURN && ++this.turns > 1) { this.ended = true; break; } // going first: the sim is turn 1 only
        if (EVENT_TYPES.has(m.type)) step.events.push({ name: typeName(m.type), ...plain(m) });
        if (SELECT_TYPES.has(m.type)) prompt = m;
      }
      if (this.cap) this.refill(messages as any[]);
      if (status === 0 || this.ended) { this.ended = true; this.prompt = null; break; }
      if (retry && !prompt && this.prompt) { this.prompt = { ...this.prompt, retry: true }; break; }
      if (!prompt) throw new Error(`engine waiting without a prompt; last: ${(messages as any[]).slice(-3).map((m) => typeName(m.type)).join(",")}`);

      const p: Prompt = { kind: typeName(prompt.type), player: prompt.player ?? 0, hint: this.hint, source: this.source, msg: plain(prompt) };
      // nothing to chain: the engine still asks at every window; pass without bothering the user
      // until the pre-turn cards are activated, you pass your chain windows so they resolve before your first action
      if (p.player === 0 && prompt.type === M.SELECT_CHAIN && !prompt.forced && this.pendingActivate.length) { this.duel.respond({ type: R.SELECT_CHAIN, index: null } as any); continue; }
      if (p.player === 0 && prompt.type === M.SELECT_CHAIN && !prompt.selects.length) { this.duel.respond({ type: R.SELECT_CHAIN, index: null } as any); continue; }
      if (p.player === 1) {
        if (prompt.type === M.SELECT_CHAIN) this.window(step, prompt);
        const auto = this.opponentAnswer(prompt);
        if (auto) { this.duel.respond(auto); continue; }
        p.opponent = true; // a pre-turn card asks its controller something: the user answers in their name
      }
      this.prompt = p;
      break;
    }
    this.timing.lastStepMs = performance.now() - t0;
  }

  /** Refill Deck: each of your cards that left the Deck puts its next copy at the bottom (while the engine waits). */
  private cap: Map<number, number> | null = null;
  private refilled = new Map<number, number>();
  private refill(messages: any[]) {
    const out: number[] = [];
    for (const m of messages) {
      if (m.type === M.MOVE && m.from.controller === 0 && m.from.location === LOC.DECK && !(m.to.controller === 0 && m.to.location === LOC.DECK)) out.push(m.card);
      else if (m.type === M.DRAW && m.player === 0) out.push(...m.drawn.map((d: any) => d.code));
    }
    for (const c of out) {
      const n = this.refilled.get(c) ?? 0;
      if (c && 1 + n < (this.cap!.get(c) ?? 1)) { this.duel.add(c, LOC.DECK, 0, POS.FACEDOWN_DEFENSE, 1); this.refilled.set(c, n + 1); }
    }
  }

  private window(step: Step, prompt: any) {
    const hand = this.setup.opponent.hand;
    if (!hand?.length) return;
    const codes = [...new Set<number>(prompt.selects.map((c: any) => c.code).filter((c: number) => hand.includes(c)))];
    if (!codes.length) return;
    const w = (step.windows ??= []);
    w.push({ n: w.length, codes, on: this.chain.at(-1) ?? null });
  }

  /** Player 1 never acts on its own: it activates the pre-turn cards at its first chance, and passes otherwise. */
  private opponentAnswer(prompt: any): OcgResponse | null {
    if (prompt.type === M.SELECT_CHAIN && this.pendingActivate.length) {
      const i = prompt.selects.findIndex((c: any) => this.pendingActivate.includes(c.code));
      if (i >= 0) {
        this.pendingActivate.splice(this.pendingActivate.indexOf(prompt.selects[i].code), 1);
        return { type: R.SELECT_CHAIN, index: i } as any;
      }
    }
    // a pre-turn card is mid-activation (chain not resolved yet): its questions go to the user
    const preTurn = this.setup.opponent.activate.length > 0 && this.chain.some((c) => this.setup.opponent.activate.includes(c));
    if (preTurn && prompt.type !== M.SELECT_CHAIN) return null;
    return defaultResponse(prompt);
  }

  /** Answer the current prompt. Returns false (and keeps the prompt, flagged retry) if the engine refused it. */
  answer(a: Answer, adds?: number[], extra?: number[]): boolean {
    if (!this.prompt) throw new Error("no prompt to answer");
    if (this.setup.deckOnly && (adds?.length || extra?.length)) throw new Error("Deck-only: cards can't be brought in");
    const p = this.prompt;
    const sig = promptSignature(p);
    this.duel.respond(a.t === "auto" ? defaultResponse(p.msg) : toResponse(p, a));
    for (const c of adds ?? []) this.duel.add(c, LOC.HAND, 0);
    for (const c of extra ?? []) this.duel.add(c, LOC.EXTRA, 0);
    this.hint = null;
    if (p.msg.type === M.SELECT_IDLECMD && a.t === "idle") {
      const list = { summon: p.msg.summons, spsummon: p.msg.special_summons, activate: p.msg.activates } as any;
      this.source = list[a.action]?.[a.index ?? 0]?.code ?? null;
    }
    this.steps.push({ answer: a, prompt: { ...p, retry: undefined }, events: [] });
    this.log.push({ answer: a, sig, ...(adds?.length ? { adds: [...adds] } : {}), ...(extra?.length ? { extra: [...extra] } : {}) });
    this.advance();
    if (this.prompt?.retry && promptSignature(this.prompt) === sig && this.steps.at(-1)!.events.length === 0) {
      // the engine refused: drop the step, keep the prompt
      this.steps.pop(); this.log.pop();
      return false;
    }
    return true;
  }

  /** Replay a log on this (fresh) session. Stops at the first prompt that differs from the recorded one. */
  replay(log: LogEntry[], from = 0, after?: (i: number) => void) {
    for (let i = from; i < log.length; i++) {
      if (!this.prompt) { this.diverged = { at: i, expected: log[i].sig, got: "duel ended" }; return; }
      const got = promptSignature(this.prompt);
      if (got !== log[i].sig) { this.diverged = { at: i, expected: log[i].sig, got }; return; }
      this.answer(log[i].answer, log[i].adds, log[i].extra);
      after?.(i + 1);
    }
  }

  /** The JS side of the duel's state (the engine side lives in wasm memory: see history.ts). Steps and log are not in it. */
  saveState() {
    return {
      prompt: this.prompt, ended: this.ended, diverged: this.diverged, deckSize: { ...this.deckSize },
      pendingActivate: [...this.pendingActivate], hint: this.hint, chain: [...this.chain], source: this.source, turns: this.turns,
      errors: this.duel.errors.length, refilled: new Map(this.refilled), hints: [...this.hints],
    };
  }
  loadState(st: ReturnType<SimSession["saveState"]>, steps: Step[], log: LogEntry[]) {
    Object.assign(this, { prompt: st.prompt, ended: st.ended, diverged: st.diverged, deckSize: { ...st.deckSize }, pendingActivate: [...st.pendingActivate], hint: st.hint, chain: [...st.chain], source: st.source, turns: st.turns, refilled: new Map(st.refilled), hints: [...st.hints] });
    this.duel.errors.length = Math.min(this.duel.errors.length, st.errors);
    this.steps = steps; this.log = log;
  }

  getLog(): LogEntry[] { return this.log.map((l) => ({ ...l })); }

  /** Board for both players: every zone the UI draws. */
  board() {
    const core = this.env.core, h = this.duel.handle;
    const FLAGS = 0x1 | 0x2 | 0x10 | 0x20 | 0x100 | 0x200 | 0x10000 | 0x80000 | 0x800000; // code position level rank atk def overlay status link (TYPE=0x8 breaks the 0.1.7 parser)
    const q = (controller: 0 | 1, location: number) =>
      core.duelQueryLocation(h, { flags: FLAGS, controller, location } as any).map((c: any, sequence: number) => (c && c.code !== undefined ? plain({ ...c, sequence }) : null));
    const side = (p: 0 | 1) => ({
      monsters: q(p, LOC.MZONE), spells: q(p, LOC.SZONE), hand: q(p, LOC.HAND).filter(Boolean),
      grave: q(p, LOC.GRAVE).filter(Boolean), banished: q(p, LOC.REMOVED).filter(Boolean),
      extraFaceUp: q(p, LOC.EXTRA).filter((c: any) => c && c.position & POS.FACEUP_ATTACK || c?.position & POS.FACEUP_DEFENSE),
      deck: this.duel.count(p, LOC.DECK), extra: this.duel.count(p, LOC.EXTRA),
      extraCodes: p === 0 ? q(p, LOC.EXTRA).filter(Boolean).map((c: any) => c.code) : [],
      // a real deck list (not the every-card Deck, ~12,000) for the pile viewer; its order is never shown
      deckCodes: p === 0 && this.duel.count(p, LOC.DECK) <= 400 ? q(p, LOC.DECK).filter(Boolean).map((c: any) => c.code) : null,
    });
    const field = core.duelQueryField(h);
    return { players: [side(0), side(1)], lp: [8000, 8000], chain: plain(field.chain) };
  }

  destroy() { this.duel.destroy(); }
}

/** Map a UI answer onto the engine response for this prompt. */
export function toResponse(p: Prompt, a: Answer): OcgResponse {
  const m = p.msg;
  const r = (x: any) => x as OcgResponse;
  switch (m.type) {
    case M.SELECT_IDLECMD: {
      if (a.t !== "idle") break;
      const map = { summon: Idle.SELECT_SUMMON, spsummon: Idle.SELECT_SPECIAL_SUMMON, repos: Idle.SELECT_POS_CHANGE, mset: Idle.SELECT_MONSTER_SET, sset: Idle.SELECT_SPELL_SET, activate: Idle.SELECT_ACTIVATE, bp: Idle.TO_BP, ep: Idle.TO_EP } as const;
      return r({ type: R.SELECT_IDLECMD, action: map[a.action], index: a.index ?? null });
    }
    case M.SELECT_BATTLECMD: return r({ type: R.SELECT_BATTLECMD, action: a.t === "battle" && a.action === "m2" ? 2 : 3, index: null });
    case M.SELECT_EFFECTYN: if (a.t === "yesno") return r({ type: R.SELECT_EFFECTYN, yes: a.yes }); break;
    case M.SELECT_YESNO: if (a.t === "yesno") return r({ type: R.SELECT_YESNO, yes: a.yes }); break;
    case M.SELECT_OPTION: if (a.t === "index") return r({ type: R.SELECT_OPTION, index: a.index ?? 0 }); break;
    case M.SELECT_CHAIN: if (a.t === "index") return r({ type: R.SELECT_CHAIN, index: a.index }); break;
    case M.SELECT_CARD: if (a.t === "indices") return r({ type: R.SELECT_CARD, indicies: a.indices }); break;
    case M.SELECT_TRIBUTE: if (a.t === "indices") return r({ type: R.SELECT_TRIBUTE, indicies: a.indices }); break;
    case M.SELECT_SUM: if (a.t === "indices") return r({ type: R.SELECT_SUM, indicies: a.indices }); break;
    case M.SELECT_UNSELECT_CARD: if (a.t === "index") return r({ type: R.SELECT_UNSELECT_CARD, index: a.index }); break;
    case M.SELECT_PLACE: if (a.t === "places") return r({ type: R.SELECT_PLACE, places: a.places }); break;
    case M.SELECT_DISFIELD: if (a.t === "places") return r({ type: R.SELECT_DISFIELD, places: a.places }); break;
    case M.SELECT_POSITION: if (a.t === "position") return r({ type: R.SELECT_POSITION, position: a.position }); break;
    case M.SELECT_COUNTER: if (a.t === "counters") return r({ type: R.SELECT_COUNTER, counters: a.counters }); break;
    case M.SORT_CARD: case M.SORT_CHAIN: if (a.t === "order") return r({ type: R.SORT_CARD, order: a.order }); break;
    case M.ANNOUNCE_RACE: if (a.t === "races") return r({ type: R.ANNOUNCE_RACE, races: a.races.map(BigInt) }); break;
    case M.ANNOUNCE_ATTRIB: if (a.t === "attributes") return r({ type: R.ANNOUNCE_ATTRIB, attributes: a.attributes }); break;
    case M.ANNOUNCE_CARD: if (a.t === "card") return r({ type: R.ANNOUNCE_CARD, card: a.code }); break;
    case M.ANNOUNCE_NUMBER: if (a.t === "number") return r({ type: R.ANNOUNCE_NUMBER, value: a.index }); break;
    case M.ROCK_PAPER_SCISSORS: return r({ type: R.ROCK_PAPER_SCISSORS, value: 1 });
  }
  throw new Error(`answer ${a.t} does not fit prompt ${p.kind}`);
}

export const DUEL_FLAGS = { MR5: OcgDuelMode.MODE_MR5, PSEUDO_SHUFFLE: DUEL_PSEUDO_SHUFFLE };
export type { OcgMessage };
