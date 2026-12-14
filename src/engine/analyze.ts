// Card analysis by real execution: build a game state, take every action the engine offers for the card,
// replay with each option choice, and record what the engine asks the player to select and what it moves.
import { OcgMessageType as M, OcgResponseType as R, SelectIdleCMDAction as Idle } from "ocgcore-wasm";
import { Duel, LOC, POS, TYPE, type EngineEnv } from "./core.ts";
import { run, type SelectionRecord } from "./player.ts";
import { PROBE_LUA, parseProbe, flags, type ProbeEffect } from "./probe.ts";

export const ZONES = { DECK: LOC.DECK, HAND: LOC.HAND, MZONE: LOC.MZONE, SZONE: LOC.SZONE, GRAVE: LOC.GRAVE, REMOVED: LOC.REMOVED, EXTRA: LOC.EXTRA, OVERLAY: LOC.OVERLAY, FZONE: LOC.FZONE } as const;
export type Zone = keyof typeof ZONES;
const zoneName = (loc: number): string => (Object.keys(ZONES) as Zone[]).find((z) => ZONES[z] === loc) ?? `0x${loc.toString(16)}`;

/** Engine-native selection hint (HINTMSG_*) to API action. */
const HINT_ACTION: Record<number, [string, Zone | null]> = {
  500: ["TRIBUTE", "GRAVE"], 501: ["DISCARD", "GRAVE"], 502: ["DESTROY", "GRAVE"], 503: ["BANISH", "REMOVED"],
  504: ["SEND_TO_GRAVE", "GRAVE"], 505: ["RETURN_TO_HAND", "HAND"], 506: ["ADD_TO_HAND", "HAND"], 507: ["RETURN_TO_DECK", "DECK"],
  508: ["NORMAL_SUMMON", "MZONE"], 509: ["SPECIAL_SUMMON", "MZONE"], 510: ["SET", null], 511: ["FUSION_MATERIAL", null],
  512: ["SYNCHRO_MATERIAL", null], 513: ["XYZ_MATERIAL", "OVERLAY"], 518: ["EQUIP", "SZONE"], 519: ["DETACH_MATERIAL", "GRAVE"],
  527: ["PLACE_ON_FIELD", null], 531: ["TRIBUTE", "GRAVE"], 533: ["LINK_MATERIAL", "GRAVE"], 551: ["TARGET", null],
  578: ["ATTACH_AS_MATERIAL", "OVERLAY"], 579: ["RETURN_TO_GRAVE", "GRAVE"],
};

const CATEGORY_ACTION: Record<string, [string, Zone | null]> = {
  TOHAND: ["ADD_TO_HAND", "HAND"], SPECIAL_SUMMON: ["SPECIAL_SUMMON", "MZONE"], TOGRAVE: ["SEND_TO_GRAVE", "GRAVE"], REMOVE: ["BANISH", "REMOVED"],
  TODECK: ["RETURN_TO_DECK", "DECK"], DESTROY: ["DESTROY", "GRAVE"], RELEASE: ["TRIBUTE", "GRAVE"], HANDES: ["DISCARD", "GRAVE"],
  LEAVE_GRAVE: ["LEAVE_GRAVE", null], EQUIP: ["EQUIP", "SZONE"], TOEXTRA: ["RETURN_TO_EXTRA", "EXTRA"],
};

export interface Scenario {
  card: number;
  /** Where the analysed card starts. */
  home: "HAND" | "MZONE" | "SZONE" | "GRAVE" | "REMOVED";
  /** Candidate card codes, placed in each of `zones` (Extra Deck monsters only go to EXTRA, GRAVE and REMOVED). */
  pool: number[];
  zones: Zone[];
  /**
   * Small fixed sets placed in other zones so costs and conditions can be paid (e.g. a monster in hand to discard).
   * Keep these small: every card in HAND/GRAVE/REMOVED is a potential material for every Extra Deck procedure,
   * and the engine evaluates those procedures combinatorially on each idle prompt.
   */
  support?: Partial<Record<Zone, number[]>>;
  /** Extra face-up monsters on player 0's field (e.g. materials). */
  field?: number[];
  opponentField?: number[];
  /** Like `support`, for player 1 (cards an effect may need on the opponent's side). */
  opponentSupport?: Partial<Record<Zone, number[]>>;
  /** User choices: at step `step` of the branch started by `action` (see actionKey), pick `code` when the engine offers it. */
  picks?: UserPick[];
  /** Test harness: activation conditions forced true, trigger/quick effects offered as ignitions (see probe.ts). */
  forceConditions?: boolean;
}

export interface UserPick { action: string; step: number; code: number }
export const actionKey = (a: ActionRef) => `${a.kind}|${a.description}|${a.location}|${a.nth}`;
const CARD_PROMPTS = new Set(["SELECT_CARD", "SELECT_TRIBUTE", "SELECT_UNSELECT_CARD"]);

export interface ExploreOptions {
  maxBranches?: number;
  timeoutMs?: number;
  /** Stop after the first branch whose action matches; used by cheap reverse indexing. */
  onlyAction?: (a: ActionRef) => boolean;
}

/** `nth` tells apart actions with the same kind, description and location (e.g. two effects with description 0). */
export interface ActionRef { kind: "ACTIVATE" | "NORMAL_SUMMON" | "SPECIAL_SUMMON"; description: string; location: string; index: number; nth: number }

export interface Interaction {
  step: number;
  phase: string;
  role: "COST" | "TARGET" | "EFFECT" | "PROCEDURE" | "SELECTION";
  action: string; // ADD_TO_HAND, SPECIAL_SUMMON, ... or SELECT when the engine gave no hint
  hint: string | null;
  destination: Zone | null;
  quantity: { min: number; max: number };
  /** Unique candidate codes grouped by zone, exactly as offered by the engine. */
  candidates: Partial<Record<string, number[]>>;
  chosen: number[];
}

export interface Movement { code: number; from: string; to: string; reason: string[]; role: "COST" | "EFFECT" | "SUMMON" | "OTHER" }

export interface Branch {
  action: ActionRef;
  /** Descriptions of the card's own chain links in this branch (ties trigger effects back to registered effects). */
  chainDescriptions: string[];
  /** Registration indexes (into registeredEffects) of the card's effects that declared operation info in this branch. */
  effectIds: number[];
  options: number[]; // SELECT_OPTION answers taken, in order
  interactions: Interaction[];
  movements: Movement[];
  operationInfo: { categories: string[]; count: number; locations: string[]; possible: boolean }[];
  stopped: string;
  errors: string[];
}

export interface CardAnalysis {
  card: number;
  scenario: { home: string; zones: Zone[]; poolSize: number };
  registeredEffects: (ProbeEffect & { typeNames: string[]; categoryNames: string[]; rangeNames: string[] })[];
  actions: ActionRef[];
  branches: Branch[];
  complete: boolean;
  incompleteReasons: string[];
  errors: string[];
  timing: { setupMs: number; exploreMs: number; branches: number };
}

function build(env: EngineEnv, sc: Scenario): Duel {
  const duel = new Duel(env);
  duel.loadScript("nbp_probe.lua", PROBE_LUA);
  const homeLoc = ZONES[sc.home];
  const homePos = sc.home === "SZONE" ? POS.FACEDOWN_ATTACK : sc.home === "HAND" ? POS.FACEDOWN_ATTACK : POS.FACEUP_ATTACK;
  duel.loadScript("nbp_on.lua", `NBP_ON = true NBP_FORCE = ${!!sc.forceConditions} NBP_HOME = ${homeLoc}`);
  duel.add(sc.card, homeLoc, 0, homePos, 0);
  duel.loadScript("nbp_off.lua", "NBP_ON = false");
  (sc.field ?? []).forEach((id, i) => duel.add(id, LOC.MZONE, 0, POS.FACEUP_ATTACK, i + (sc.home === "MZONE" ? 1 : 0)));
  (sc.opponentField ?? []).forEach((id, i) => duel.add(id, LOC.MZONE, 1, POS.FACEUP_ATTACK, i));
  for (const zone of sc.zones) {
    for (const id of sc.pool) {
      // a copy in the home zone would offer the same actions from the same location; elsewhere it stays (Malicious summons its own copies)
      if (id === sc.card && zone === sc.home) continue;
      const extra = env.db.isExtra(id);
      if (zone === "EXTRA" ? !extra : extra && (zone === "DECK" || zone === "HAND")) continue;
      duel.add(id, ZONES[zone], 0, zone === "DECK" || zone === "EXTRA" ? POS.FACEDOWN_DEFENSE : zone === "HAND" ? POS.FACEDOWN_ATTACK : POS.FACEUP_ATTACK);
    }
  }
  for (const [p, sup] of [[0, sc.support], [1, sc.opponentSupport]] as const) {
    for (const [zone, ids] of Object.entries(sup ?? {}) as [Zone, number[]][]) {
      ids.forEach((id, i) => duel.add(id, ZONES[zone], p, zone === "DECK" || zone === "EXTRA" ? POS.FACEDOWN_DEFENSE : zone === "HAND" || zone === "SZONE" ? POS.FACEDOWN_ATTACK : POS.FACEUP_ATTACK,
        zone === "SZONE" ? i + (p === 0 && sc.home === "SZONE" ? 1 : 0) : 0));
    }
  }
  // the opponent needs a deck so the duel does not end at the first draw
  for (let i = 0; i < 5; i++) duel.add(89631139, LOC.DECK, 1);
  duel.start();
  return duel;
}

const actionsOf = (msg: any, card: number): ActionRef[] => {
  const out: ActionRef[] = [];
  msg.activates.forEach((a: any, i: number) => a.code === card && out.push({ kind: "ACTIVATE", description: a.description.toString(), location: zoneName(a.location), index: i, nth: 0 }));
  msg.summons.forEach((a: any, i: number) => a.code === card && out.push({ kind: "NORMAL_SUMMON", description: "0", location: zoneName(a.location), index: i, nth: 0 }));
  msg.special_summons.forEach((a: any, i: number) => a.code === card && out.push({ kind: "SPECIAL_SUMMON", description: "0", location: zoneName(a.location), index: i, nth: 0 }));
  const seen = new Map<string, number>();
  return out.map((x) => { const k = `${x.kind}|${x.description}|${x.location}`; const nth = seen.get(k) ?? 0; seen.set(k, nth + 1); return { ...x, nth }; });
};
const idleAction = { ACTIVATE: Idle.SELECT_ACTIVATE, NORMAL_SUMMON: Idle.SELECT_SUMMON, SPECIAL_SUMMON: Idle.SELECT_SPECIAL_SUMMON };

export function analyze(env: EngineEnv, sc: Scenario, opts: ExploreOptions = {}): CardAnalysis {
  const maxBranches = opts.maxBranches ?? 24;
  const deadline = performance.now() + (opts.timeoutMs ?? 20_000);
  const t0 = performance.now();
  const incompleteReasons: string[] = [];

  // 1. discovery: which actions does the engine offer for this card in this state?
  const disc = build(env, sc);
  const setupMs = performance.now() - t0;
  let actions: ActionRef[] = [];
  const discRun = run(disc, (m: any) => {
    if (m.type === M.SELECT_IDLECMD) { actions = actionsOf(m, sc.card).filter((x) => x.location === sc.home); return "STOP"; }
  });
  const probe = parseProbe(disc.debug);
  const errors = [...disc.errors.filter((e) => !e.startsWith("missing script")), ...(discRun.stopped !== "STRATEGY" ? [`discovery ended: ${discRun.stopped}`] : [])];
  disc.destroy();
  if (opts.onlyAction) actions = actions.filter(opts.onlyAction);

  const registeredEffects = probe.effects.filter((e) => e.card === sc.card).map((e) => ({
    ...e,
    typeNames: flags(probe.consts, "EFFECT_TYPE_", e.type),
    categoryNames: flags(probe.consts, "CATEGORY_", e.category),
    rangeNames: flags(probe.consts, "LOCATION_", e.range),
  }));

  // 2. exploration: one fresh duel per (action, option path); replaying is how branches are explored
  const branches: Branch[] = [];
  const queue: { action: ActionRef; path: number[] }[] = actions.map((action) => ({ action, path: [] }));
  while (queue.length) {
    if (branches.length >= maxBranches) { incompleteReasons.push(`branch limit ${maxBranches} reached, ${queue.length} unexplored`); break; }
    if (performance.now() > deadline) { incompleteReasons.push(`timeout, ${queue.length} branches unexplored`); break; }
    const { action, path } = queue.shift()!;
    const duel = build(env, sc);
    const debugStart = duel.debug.length;
    const options: { n: number; chosen: number }[] = [];
    let acted = false;
    let triggered = false;
    let result;
    try {
      const picks = (sc.picks ?? []).filter((p) => p.action === actionKey(action));
      result = run(duel, (m: any, ctx) => {
        if (performance.now() > deadline) throw new Error("timeout");
        if (m.type === M.SELECT_IDLECMD || m.type === M.SELECT_BATTLECMD) {
          if (acted) return "STOP";
          acted = true;
          // replays are deterministic, but re-resolve the index by identity rather than trusting it
          const now = actionsOf(m, sc.card).find((x) => x.kind === action.kind && x.description === action.description && x.location === action.location && x.nth === action.nth);
          if (!now) throw new Error(`action ${action.kind} ${action.description} not offered on replay`);
          return { type: R.SELECT_IDLECMD, action: idleAction[action.kind], index: now.index } as any;
        }
        // the user's own choice for this step (e.g. the monster Small World reveals), when the engine offers that card
        const rec = ctx.log[ctx.log.length - 1];
        if (picks.length && rec && rec.source === sc.card && CARD_PROMPTS.has(rec.kind)) {
          const step = ctx.log.filter((s) => s.source === sc.card && s.kind !== "SELECT_IDLECMD" && s.kind !== "SELECT_CHAIN" && s.candidates.length).length - 1;
          const p = picks.find((x) => x.step === step);
          const j = p ? rec.candidates.findIndex((c) => c.code === p.code) : -1;
          if (j >= 0) {
            if (m.type === M.SELECT_UNSELECT_CARD) return { type: R.SELECT_UNSELECT_CARD, index: j } as any;
            const rest = [...rec.candidates.keys()].filter((i) => i !== j).slice(0, Math.max(0, (m.min ?? 1) - 1));
            return { type: m.type === M.SELECT_TRIBUTE ? R.SELECT_TRIBUTE : R.SELECT_CARD, indicies: [j, ...rest] } as any;
          }
        }
        // decision points explored by replay: effect options and declared numbers (e.g. Reasoning's level)
        if (m.type === M.SELECT_OPTION || m.type === M.ANNOUNCE_NUMBER) {
          const chosen = path[options.length] ?? 0;
          options.push({ n: m.options.length, chosen });
          return m.type === M.SELECT_OPTION ? { type: R.SELECT_OPTION, index: chosen } as any : { type: R.ANNOUNCE_NUMBER, value: chosen } as any;
        }
        if (m.type === M.SELECT_CHAIN && acted && !triggered) {
          // after a summon, activate the card's own trigger if the engine offers it
          const i = m.selects.findIndex((s: any) => s.code === sc.card);
          if (i >= 0) { triggered = true; return { type: R.SELECT_CHAIN, index: i } as any; }
        }
        if (m.type === M.SELECT_EFFECTYN) return { type: R.SELECT_EFFECTYN, yes: m.code === sc.card } as any;
      });
    } catch (e: any) {
      errors.push(String(e?.message ?? e));
      if (String(e?.message) === "timeout") incompleteReasons.push("timeout inside a branch");
      duel.destroy();
      continue;
    }
    // siblings for every option prompt beyond the forced prefix
    for (let d = path.length; d < options.length; d++) {
      for (let alt = 1; alt < options[d].n; alt++) queue.push({ action, path: [...options.slice(0, d).map((o) => o.chosen), alt] });
    }
    const bp = parseProbe(duel.debug.slice(debugStart));
    const opCats = bp.opinfo.flatMap((o) => flags(probe.consts, "CATEGORY_", o.category));
    branches.push({
      action,
      effectIds: [...new Set(bp.opinfo.filter((o) => o.owner === sc.card && o.effect != null).map((o) => o.effect!))],
      chainDescriptions: result.messages.filter((m: any) => m.type === M.CHAINING && m.code === sc.card).map((m: any) => m.description.toString()),
      options: options.map((o) => o.chosen),
      // when the prompt hint is card-specific text, fall back to the operation info the script declared
      interactions: interactions(result.selections, sc.card, probe.consts, result.messages).map((i) => {
        if (i.action !== "SELECT" || !opCats.length) return i;
        const [action, destination] = CATEGORY_ACTION[opCats.find((c) => CATEGORY_ACTION[c]) ?? ""] ?? ["SELECT", null];
        return { ...i, action, destination };
      }),
      movements: movements(result.messages, probe.consts),
      operationInfo: bp.opinfo.map((o) => ({ categories: flags(probe.consts, "CATEGORY_", o.category), count: o.count, locations: flags(probe.consts, "LOCATION_", o.param), possible: o.possible })),
      stopped: result.stopped,
      errors: duel.errors.filter((e) => !e.startsWith("missing script")),
    });
    duel.destroy();
  }
  if (!actions.length) incompleteReasons.push("no action offered by the engine in this scenario");

  return {
    card: sc.card,
    scenario: { home: sc.home, zones: sc.zones, poolSize: sc.pool.length },
    registeredEffects, actions, branches,
    complete: incompleteReasons.length === 0,
    incompleteReasons, errors,
    timing: { setupMs, exploreMs: performance.now() - t0 - setupMs, branches: branches.length },
  };
}

function interactions(sel: SelectionRecord[], card: number, consts: Record<string, number>, messages: any[]): Interaction[] {
  const costMoved = new Set(messages.filter((m) => m.type === M.MOVE && (m.reason & 0x80)).map((m) => m.card));
  const hintName = (h: number | null) => (h == null ? null : Object.entries(consts).find(([k, v]) => k.startsWith("HINTMSG_") && v === h)?.[0] ?? String(h));
  return sel
    .filter((s) => s.source === card && s.kind !== "SELECT_IDLECMD" && s.kind !== "SELECT_CHAIN" && s.candidates.length)
    .map((s, step) => {
      const [action, destination] = (s.hint != null && HINT_ACTION[s.hint]) || ["SELECT", null];
      const chosen = (s.chosen ?? []).map((i) => s.candidates[i]?.code).filter(Boolean);
      const role: Interaction["role"] =
        s.phase === "PROCEDURE" ? "PROCEDURE" : s.phase === "RESOLUTION" ? "EFFECT"
          : s.hint === 551 || targetedAfter(s, sel, messages) ? "TARGET" : chosen.some((c) => costMoved.has(c)) ? "COST" : "SELECTION";
      const candidates: Partial<Record<string, number[]>> = {};
      for (const c of s.candidates) {
        const z = (c.controller === 1 ? "OPP_" : "") + zoneName(c.location);
        (candidates[z] ??= []).includes(c.code) || candidates[z]!.push(c.code);
      }
      return { step, phase: s.phase, role, action, hint: hintName(s.hint), destination, quantity: { min: s.min ?? 1, max: s.max ?? 1 }, candidates, chosen };
    });
}

// the engine emits MSG_BECOME_TARGET when a selection becomes the chain's target
function targetedAfter(s: SelectionRecord, sel: SelectionRecord[], messages: any[]) {
  if (s.phase !== "ACTIVATION") return false;
  const end = sel.find((x) => x.at > s.at)?.at ?? messages.length;
  return messages.slice(s.at, end).some((m) => m.type === M.BECOME_TARGET);
}

function movements(messages: any[], consts: Record<string, number>): Movement[] {
  return messages.filter((m) => m.type === M.MOVE && m.from.location !== m.to.location && m.card).map((m) => ({
    code: m.card,
    from: zoneName(m.from.location),
    to: zoneName(m.to.location),
    reason: flags(consts, "REASON_", m.reason),
    role: m.reason & 0x80 ? "COST" : m.reason & 0x40 ? "EFFECT" : m.reason & (0x10 | 0x800 | 0x8) ? "SUMMON" : "OTHER",
  }));
}

export { TYPE };
