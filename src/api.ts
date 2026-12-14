// High-level query API. Independent of OCGCore internals: callers see card codes, zones and statuses only.
import type { EngineEnv } from "./engine/core.ts";
import { TYPE } from "./engine/core.ts";
import { analyze, actionKey, type CardAnalysis, type Interaction, type Scenario, type Zone } from "./engine/analyze.ts";
import { possibleSummons } from "./engine/summons.ts";

export type Validation = "FILTER_MATCHED" | "CONDITIONAL" | "SCENARIO_VALIDATED" | "UNSUPPORTED" | "INCOMPLETE";
export type SourceZone = "DECK" | "HAND" | "GRAVE" | "REMOVED" | "EXTRA";

export interface EffectResult {
  effectIndex: number | null; // index into registeredEffects, null when it cannot be tied to one
  branch: number;
  trigger: string; // ACTIVATE / NORMAL_SUMMON / SPECIAL_SUMMON, plus the card's starting zone
  options: number[];
  action: string;
  source: string[];
  destination: string | null;
  role: Interaction["role"];
  quantity: { min: number; max: number };
  matchingCardIds: number[];
  /** What the replay actually did (first batch that produced this step): one concrete resolution, not every possibility. */
  resolved: { code: number; from: string; to: string; role: string }[];
  validation: Validation;
  conditions: string[];
  limitations: string[];
  /** Branch identity and selection step index, for `QueryOptions.picks`. */
  actionKey: string;
  step: number;
  /** Cards the test player chose at this step (first batch that produced it). */
  chosen: number[];
  /** Found only by the test harness pass: activation condition forced true, board auto-filled. */
  forced?: true;
}

export interface QueryResult {
  cardId: number;
  effects: EffectResult[];
  registeredEffects: CardAnalysis["registeredEffects"];
  unexploredEffects: { effectIndex: number; validation: Validation; reason: string }[];
  complete: boolean;
  incompleteReasons: string[];
  errors: string[];
  scenarios: CardAnalysis["scenario"][];
}

export interface QueryOptions {
  source?: SourceZone | "ALL";
  /** Candidate codes. Default: the whole catalogue legal for the zone (Universal Card Pool). */
  pool?: number[];
  /** Override where the analysed card starts; default tries HAND, then MZONE, GRAVE, SZONE. */
  home?: Scenario["home"];
  maxBranches?: number;
  timeoutMs?: number;
  /** User choices per step: the card is placed in `zone` for every batch and chosen when offered. */
  picks?: { action: string; step: number; code: number; zone: string }[];
  /** Second pass for effects the natural scenario never offered (default true): see `forcedBoard`. */
  forceConditions?: boolean;
  /** Candidates per duel. Default per zone, see BATCH. */
  batchSize?: number;
  onProgress?: (stage: string, done: number, total: number) => void;
}

/** Measured safe batch sizes (desktop, Node 22): above these, idle-time effect checks grow combinatorially. */
export const BATCH: Record<SourceZone, number> = { DECK: 20_000, EXTRA: 5_000, HAND: 250, GRAVE: 100, REMOVED: 250 };

const MOVE_ACTIONS = new Set(["SEND_TO_GRAVE", "BANISH", "RETURN_TO_DECK", "RETURN_TO_HAND", "ADD_TO_HAND", "DISCARD", "DESTROY", "TRIBUTE", "PLACE_ON_FIELD", "ATTACH_AS_MATERIAL", "XYZ_MATERIAL", "DETACH_MATERIAL", "EQUIP", "RETURN_TO_GRAVE"]);

/** Universal pool for a zone, from the card DB (tokens never; Extra Deck monsters only where the rules allow them). */
export function catalogueFor(env: EngineEnv, zone: SourceZone): number[] {
  return [...env.db.rows.values()].filter((r) => {
    if (r[3] & TYPE.TOKEN || r[1]) return false; // alternate artworks (alias) duplicate their original
    const extra = env.db.isExtra(r[0]);
    return zone === "EXTRA" ? extra : zone === "DECK" || zone === "HAND" ? !extra : true;
  }).map((r) => r[0]);
}

/** Effect-less Normal Monsters, one per level 1..8, so costs like "send 1 monster from your hand" can be paid. */
function supportCards(env: EngineEnv): number[] {
  const byLevel = new Map<number, number>();
  for (const r of env.db.rows.values()) {
    if ((r[3] & 0x11) === 0x11 && !(r[3] & ~0x11) && !r[1] && !byLevel.has(r[6] & 0xff)) byLevel.set(r[6] & 0xff, r[0]);
  }
  return [...byLevel.entries()].filter(([l]) => l >= 1 && l <= 8).map(([, id]) => id);
}

/** Bump when analysis output changes for the same input: part of the browser result-cache key. */
export const ENGINE_REV = "2026-12-14.2";

// Harness fixtures, not expected results: an inert Effect Monster and a set Spell, so effects that need
// "an Effect Monster", "a Spell/Trap" or "a monster your opponent controls" can be activated.
const EFFECT_VEILER = 97268402, POT_OF_GREED = 55144522;

/** Auto-filled board for the forced pass: monsters, a set card, hand, GY and banished cards on both sides. */
function forcedBoard(env: EngineEnv, support: number[], zone: SourceZone): Pick<Scenario, "support" | "field" | "opponentField" | "opponentSupport"> {
  const has = (id: number) => env.db.get(id) ? [id] : [];
  const not = (z: SourceZone) => (zone === z ? [] : support);
  return {
    field: [support[3], ...has(EFFECT_VEILER)],
    opponentField: [support[3], support[6], ...has(EFFECT_VEILER)],
    support: { HAND: not("HAND"), GRAVE: not("GRAVE"), DECK: not("DECK"), REMOVED: not("REMOVED").slice(0, 3), SZONE: has(POT_OF_GREED) },
    opponentSupport: { HAND: support.slice(0, 3), GRAVE: support, REMOVED: support.slice(0, 3), SZONE: has(POT_OF_GREED) },
  };
}

/** Put each user-picked card in its zone, in every batch, so later steps see the same choice whatever the batch. */
function withPicks(sc: Scenario, picks: QueryOptions["picks"]): Scenario {
  if (!picks?.length) return sc;
  const out: Scenario = { ...sc, picks, field: [...(sc.field ?? [])], opponentField: [...(sc.opponentField ?? [])], support: { ...sc.support }, opponentSupport: { ...sc.opponentSupport } };
  for (const p of picks) {
    const opp = p.zone.startsWith("OPP_");
    const z = p.zone.replace(/^OPP_/, "") as Zone;
    if (z === "MZONE") (opp ? out.opponentField! : out.field!).push(p.code);
    else if (["HAND", "GRAVE", "REMOVED", "DECK", "SZONE", "EXTRA"].includes(z)) {
      const side = opp ? out.opponentSupport! : out.support!;
      side[z] = [...(side[z] ?? []), p.code];
    }
  }
  return out;
}

/**
 * Where to put the analysed card: read the effects its own initial_effect registers (one tiny duel),
 * and keep only zones an effect can be used from. HAND always stays: Spells activate and monsters are summoned from it.
 */
function homesFor(env: EngineEnv, cardId: number): Scenario["home"][] {
  const a = analyze(env, { card: cardId, home: "HAND", pool: [], zones: [] }, { maxBranches: 0 });
  const ranges = new Set(a.registeredEffects.flatMap((e) => e.rangeNames));
  const trap = (env.db.get(cardId)![3] & TYPE.TRAP) !== 0;
  const homes: Scenario["home"][] = ["HAND"];
  if (ranges.has("MZONE")) homes.push("MZONE");
  if (ranges.has("GRAVE")) homes.push("GRAVE");
  if (trap || (ranges.has("SZONE") && !ranges.has("HAND"))) homes.push("SZONE");
  if (ranges.has("REMOVED")) homes.push("REMOVED");
  return homes;
}

export function analyzeCard(env: EngineEnv, cardId: number, opts: QueryOptions = {}): QueryResult {
  if (!env.db.get(cardId)) throw new Error(`unknown card ${cardId}`);
  const zones: SourceZone[] = !opts.source || opts.source === "ALL" ? ["DECK", "HAND", "GRAVE", "REMOVED", "EXTRA"] : [opts.source];
  const homes: Scenario["home"][] = opts.home ? [opts.home] : homesFor(env, cardId);
  const support = supportCards(env);
  const out: QueryResult = { cardId, effects: [], registeredEffects: [], unexploredEffects: [], complete: true, incompleteReasons: [], errors: [], scenarios: [] };
  const reached = new Set<number>();
  const deadline = performance.now() + (opts.timeoutMs ?? 60_000);

  const merged = new Map<string, EffectResult>();
  const branchIds = new Map<string, number>();
  const ACTIVATABLE = ["ACTIVATE", "IGNITION", "QUICK_O", "QUICK_F", "TRIGGER_O", "TRIGGER_F"];
  let forcedTargets = new Set<number>();
  for (const forced of [false, true]) {
  if (forced) {
    if (opts.forceConditions === false) break;
    forcedTargets = new Set(out.registeredEffects.map((e, i) => (!reached.has(i) && e.typeNames.some((t) => ACTIVATABLE.includes(t)) ? i : -1)).filter((i) => i >= 0));
    if (!forcedTargets.size) break;
  }
  for (const zone of zones) {
    const pool = opts.pool ?? catalogueFor(env, zone);
    const isUniversal = !opts.pool;
    // shortcut: fixed batch sizes measured on desktop (docs/REPORT.md); adaptive sizing would need a killable worker per batch
    const size = opts.batchSize ?? BATCH[zone];
    const isMonster = (env.db.get(cardId)![3] & TYPE.MONSTER) !== 0;
    const usable = homes.filter((h) => h !== "MZONE" || isMonster);
    const skipped = new Map<string, number>(); // home -> batches where it offered no action
    const keysByHome = new Map<string, Set<string>>(); // home -> merged keys it produced
    // Monsters, Spells and Traps never share a batch: a Ritual/Fusion Spell next to hundreds of monsters in the same
    // zone makes the engine's activation check enumerate material combinations (measured: hang with 250 hand cards).
    const chunks: number[][] = [];
    for (const mask of [TYPE.MONSTER, TYPE.SPELL, TYPE.TRAP]) {
      const group = pool.filter((c) => (env.db.get(c)?.[3] ?? 0) & mask);
      for (let i = 0; i < group.length; i += size) chunks.push(group.slice(i, i + size));
    }
    let off = 0;
    for (const chunk of chunks) {
      off += chunk.length;
      opts.onProgress?.(zone, off - chunk.length, pool.length);
      if (performance.now() > deadline) { out.complete = false; out.incompleteReasons.push(`timeout: ${zone} analysed ${off - chunk.length}/${pool.length} candidates`); break; }
      // every home is tried: a monster's Normal Summon from HAND must not hide its field/GY/banished effects
      for (const home of usable) {
      const sc: Scenario = withPicks(forced
        ? { card: cardId, home, pool: chunk, zones: [zone], forceConditions: true, ...forcedBoard(env, support, zone) }
        : { card: cardId, home, pool: chunk, zones: [zone], support: { HAND: support.filter(() => zone !== "HAND"), GRAVE: support.filter(() => zone !== "GRAVE"), DECK: support.filter(() => zone !== "DECK") } }, opts.picks);
      const a = analyze(env, sc, { maxBranches: opts.maxBranches, timeoutMs: Math.max(1000, deadline - performance.now()) });
      if (!out.registeredEffects.length) out.registeredEffects = a.registeredEffects;
      out.errors.push(...a.errors);
      if (!a.actions.length) { skipped.set(home, (skipped.get(home) ?? 0) + 1); continue; } // e.g. no legal target in this batch
      if (!keysByHome.has(home)) keysByHome.set(home, new Set());
      if (!out.scenarios.some((x) => x.zones[0] === zone && x.home === home)) out.scenarios.push({ ...a.scenario, poolSize: pool.length });
      if (!a.complete) { out.complete = false; out.incompleteReasons.push(...a.incompleteReasons.map((r) => `${zone}/${home}: ${r}`)); }
      for (const b of a.branches) {
        const bkey = `${forced ? "F|" : ""}${zone}|${b.action.kind}|${b.action.location}|${b.action.description}|${b.action.nth}|${b.options}`;
        if (!branchIds.has(bkey)) branchIds.set(bkey, branchIds.size);
        const descs = [b.action.description, ...b.chainDescriptions].filter((d) => d !== "0");
        const byId = b.effectIds.find((i) => i < a.registeredEffects.length) ?? -1;
        const effectIndex = byId >= 0 ? byId : a.registeredEffects.findIndex((e) => descs.includes(String(e.description)));
        const eff = effectIndex >= 0 ? a.registeredEffects[effectIndex] : a.registeredEffects.length === 1 && (b.action.kind === "ACTIVATE" || b.effectIds.length || b.chainDescriptions.length) ? a.registeredEffects[0] : null; // a bare summon is no effect
        const ei = eff ? a.registeredEffects.indexOf(eff) : null;
        if (forced && (ei == null || !forcedTargets.has(ei))) continue; // the harness only fills gaps of the natural pass
        if (ei != null) reached.add(ei);
        const opInfoLocs = [...new Set(b.operationInfo.flatMap((o) => o.locations))];
        const base = { effectIndex: ei, branch: branchIds.get(bkey)!, trigger: `${b.action.kind}@${b.action.location}`, options: b.options };
        const steps = b.interactions.length ? b.interactions : [null];
        steps.forEach((i, step) => {
          const key = `${bkey}|${step}`;
          keysByHome.get(home)!.add(key);
          const matches = i ? Object.entries(i.candidates).filter(([z]) => z === zone).flatMap(([, ids]) => ids!) : [];
          const prev = merged.get(key);
          if (prev) { for (const m of matches) if (!prev.matchingCardIds.includes(m)) prev.matchingCardIds.push(m); return; }
          const limitations: string[] = [];
          if (eff?.countLimit) limitations.push(`count limit ${eff.countLimit}${eff.countLimitCode ? ` (code ${eff.countLimitCode})` : ""}`);
          if (opInfoLocs.length) limitations.push(`operation info locations: ${opInfoLocs.join("|")}`);
          if (chunks.length > 1) limitations.push(`candidates found in ${chunks.length} batches (≤${size}, monsters/spells/traps apart): group-dependent filters (e.g. "different names") are evaluated per batch`);
          if (!i) limitations.push("the effect resolved without asking for a card selection");
          merged.set(key, {
            ...base, actionKey: actionKey(b.action), step, chosen: i?.chosen ?? [],
            action: i ? i.action : b.operationInfo[0]?.categories.join("|") || "NO_SELECTION",
            source: i ? Object.keys(i.candidates) : [], destination: i?.destination ?? null, role: i?.role ?? "EFFECT",
            quantity: i?.quantity ?? { min: 0, max: 0 }, matchingCardIds: matches,
            resolved: b.movements.filter((mv) => mv.code !== cardId && (mv.role === "EFFECT" || mv.role === "COST" || mv.role === "SUMMON")).map((mv) => ({ code: mv.code, from: mv.from, to: mv.to, role: mv.role })),
            validation: !isUniversal ? "INCOMPLETE" : forced ? "CONDITIONAL" : "SCENARIO_VALIDATED",
            conditions: forced ? ["activation condition forced true by the test harness; board auto-filled (monsters, set card, GY, banished on both sides)"]
              : eff?.hasCondition ? ["activation condition (true in this scenario)"] : [],
            limitations, ...(forced ? { forced: true as const } : {}),
          });
        });
      }
      }
    }
    // A batch where a home offered nothing is read as "no eligible card in it". Sound for min 1; for min > 1 the
    // batch may hold eligible cards that only fall short of the minimum together, so say so.
    for (const [home, keys] of keysByHome) {
      const n = skipped.get(home);
      if (!n) continue;
      for (const k of keys) {
        const e = merged.get(k)!;
        if (e.quantity.min > 1) { out.complete = false; out.incompleteReasons.push(`${zone}/${home}: ${n} batch(es) offered no action; a selection of min ${e.quantity.min} may have lost cards`); }
        else e.limitations.push(`${n} batch(es) from ${home} offered no action and were read as holding no eligible card`);
      }
    }
    if (!isUniversal && !forced) { out.complete = false; out.incompleteReasons.push(`${zone}: custom pool of ${pool.length} cards, not the full catalogue`); }
  }
  }
  out.errors = [...new Set(out.errors)];
  out.effects = [...merged.values()];
  if (!out.complete) for (const e of out.effects) e.validation = "INCOMPLETE";
  out.registeredEffects.forEach((e, i) => {
    if (reached.has(i)) return;
    const passive = !e.typeNames.some((t) => ACTIVATABLE.includes(t));
    out.unexploredEffects.push({ effectIndex: i, validation: passive ? "UNSUPPORTED" : "CONDITIONAL", reason: passive ? "continuous/procedure effect: not explored as an action" : opts.forceConditions === false ? "the engine never offered this effect in the scenarios tried" : "never offered, even with its condition forced and the board auto-filled (event-dependent target or cost?)" });
  });
  if (out.unexploredEffects.some((u) => u.validation === "CONDITIONAL")) { out.complete = false; out.incompleteReasons.push("some activatable effects were not reachable in the generated scenarios"); }
  return out;
}

const filterEffects = (r: QueryResult, pred: (e: EffectResult) => boolean): QueryResult => ({ ...r, effects: r.effects.filter(pred) });

export const getCardEffects = (env: EngineEnv, cardId: number, opts?: QueryOptions) => analyzeCard(env, cardId, opts);
export const getSearchableCards = (env: EngineEnv, cardId: number, opts?: QueryOptions) => filterEffects(analyzeCard(env, cardId, opts), (e) => e.action === "ADD_TO_HAND" && e.role !== "COST");
export const getSummonableCards = (env: EngineEnv, cardId: number, opts?: QueryOptions) => filterEffects(analyzeCard(env, cardId, opts), (e) => e.action === "SPECIAL_SUMMON" || e.action === "NORMAL_SUMMON");
export const getMovableCards = (env: EngineEnv, cardId: number, opts?: QueryOptions) => filterEffects(analyzeCard(env, cardId, opts), (e) => MOVE_ACTIONS.has(e.action));
export const getPossibleSummons = (env: EngineEnv, materials: number[], opts?: Parameters<typeof possibleSummons>[2]) => possibleSummons(env, materials, opts);

/** Custom game state: the caller places every card; returns whether `targetId` is offered for `action`. */
export function validateInteraction(env: EngineEnv, cardId: number, gameState: Omit<Scenario, "card"> & { targetId: number; action?: string }) {
  const a = analyze(env, { ...gameState, card: cardId });
  const hits = a.branches.flatMap((b) => b.interactions).filter((i) => (!gameState.action || i.action === gameState.action) && Object.values(i.candidates).some((ids) => ids!.includes(gameState.targetId)));
  return { valid: hits.length > 0, validation: (hits.length ? "SCENARIO_VALIDATED" : a.complete ? "SCENARIO_VALIDATED" : "INCOMPLETE") as Validation, interactions: hits, analysis: a };
}

// ---- reverse relations: an index built by running cards forward, then inverted ----
export interface RelationIndex { version: Record<string, string>; analysed: number[]; relations: Record<string, { from: number; action: string; role: string; zone: string }[]> }

export function buildRelationIndex(env: EngineEnv, cardIds: number[], opts: QueryOptions & { version?: Record<string, string> } = {}): RelationIndex {
  const idx: RelationIndex = { version: opts.version ?? {}, analysed: [], relations: {} };
  for (const id of cardIds) {
    const r = analyzeCard(env, id, opts);
    idx.analysed.push(id);
    for (const e of r.effects) for (const target of e.matchingCardIds) {
      (idx.relations[target] ??= []).push({ from: id, action: e.action, role: e.role, zone: e.source.join("|") });
    }
  }
  return idx;
}

export function getReverseRelations(index: RelationIndex, cardId: number, opts: { action?: string } = {}) {
  const rel = (index.relations[cardId] ?? []).filter((r) => !opts.action || r.action === opts.action);
  return { cardId, relations: rel, coverage: { analysedCards: index.analysed.length }, complete: false, note: "only cards present in the index were analysed forward" };
}
