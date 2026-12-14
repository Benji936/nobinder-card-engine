// Summon Finder: put the materials face-up on the field and the candidates in the Extra Deck.
// The engine's own MSG_SELECT_IDLECMD.special_summons lists every monster whose summon procedure
// (Project Ignis proc_synchro/proc_xyz/proc_link.lua, card-specific procedures) currently passes.
import { OcgMessageType as M, OcgResponseType as R, SelectIdleCMDAction as Idle } from "ocgcore-wasm";
import { Duel, LOC, POS, type EngineEnv, TYPE } from "./core.ts";
import { run } from "./player.ts";

export interface SummonOptions {
  /** Candidate Extra Deck monsters; defaults to every Fusion/Synchro/Xyz/Link monster in the DB. */
  pool?: number[];
  /** Also replay each summon to report the materials the engine actually used. Costs one duel per result. */
  materials?: boolean;
  maxResults?: number;
  timeoutMs?: number;
  /** Face-up opponent monsters, e.g. a continuous lock such as Vanity's Fiend. */
  opponentField?: number[];
  /**
   * A Fusion Spell (e.g. Polymerization, 24094653) put in the hand: it is activated and the Fusion Monsters
   * its own resolution offers from the Extra Deck are added (method FUSION, `via` the spell).
   */
  fusionSpell?: number;
  /** Player 0's face-up Spell & Trap Zone cards by zone (0-4); a monster there is a face-up Monster Card, not a monster. */
  spellTrap?: { code: number; seq: number }[];
  /** Player 0's face-up Field Spell. */
  fieldSpell?: number;
  /** Cards in player 0's hand and GY so costs can be paid (discard 1 Spell/Trap…); use non-monsters, never materials. */
  hand?: number[];
  grave?: number[];
}

export interface SummonResult {
  code: number;
  method: "SYNCHRO" | "XYZ" | "LINK" | "FUSION" | "OTHER";
  /** Material prompts as offered by the procedure: candidate codes per prompt. */
  materialPrompts?: { hint: number | null; min: number; max: number; candidates: number[] }[];
  /** Cards moved with REASON_MATERIAL during the replay. */
  materialsUsed?: number[];
  summoned?: boolean;
  /** Set when the monster was offered by `fusionSpell`'s resolution rather than by a summon procedure. */
  via?: number;
}

function build(env: EngineEnv, materials: number[], pool: number[], opts: SummonOptions = {}, extraHand: number[] = []) {
  const opponentField = opts.opponentField ?? [];
  const duel = new Duel(env);
  [...(opts.hand ?? []), ...extraHand].forEach((id) => duel.add(id, LOC.HAND, 0, POS.FACEDOWN_DEFENSE));
  (opts.grave ?? []).forEach((id) => duel.add(id, LOC.GRAVE, 0, POS.FACEUP_ATTACK));
  (opts.spellTrap ?? []).forEach(({ code, seq }) => duel.add(code, LOC.SZONE, 0, POS.FACEUP_ATTACK, seq));
  if (opts.fieldSpell) duel.add(opts.fieldSpell, LOC.FZONE, 0, POS.FACEUP_ATTACK);
  materials.forEach((id, i) => duel.add(id, LOC.MZONE, 0, POS.FACEUP_ATTACK, i));
  opponentField.forEach((id, i) => duel.add(id, LOC.MZONE, 1, POS.FACEUP_ATTACK, i));
  for (const id of pool) duel.add(id, LOC.EXTRA, 0, POS.FACEDOWN_DEFENSE);
  for (let i = 0; i < 5; i++) duel.add(89631139, LOC.DECK, 1);
  // a player 0 Deck card keeps draw-phase rules quiet
  duel.add(89631139, LOC.DECK, 0);
  duel.start();
  return duel;
}

const methodOf = (type: number): SummonResult["method"] =>
  type & TYPE.SYNCHRO ? "SYNCHRO" : type & TYPE.XYZ ? "XYZ" : type & TYPE.LINK ? "LINK" : type & TYPE.FUSION ? "FUSION" : "OTHER";

export function possibleSummons(env: EngineEnv, materials: number[], opts: SummonOptions = {}) {
  if (materials.length > 5) throw new Error("at most 5 main monster zones");
  const t0 = performance.now();
  const pool = opts.pool ?? [...env.db.rows.values()].filter((r) => r[3] & (TYPE.SYNCHRO | TYPE.XYZ | TYPE.LINK | TYPE.FUSION)).map((r) => r[0]);
  const deadline = t0 + (opts.timeoutMs ?? 30_000);
  const duel = build(env, materials, pool, opts);
  const setupMs = performance.now() - t0;
  let offered: { code: number; index: number }[] = [];
  run(duel, (m: any) => {
    if (m.type === M.SELECT_IDLECMD) {
      offered = m.special_summons.map((s: any, index: number) => ({ code: s.code, location: s.location, index })).filter((s: any) => s.location === LOC.EXTRA);
      return "STOP";
    }
  });
  const errors = duel.errors.filter((e) => !e.startsWith("missing script"));
  duel.destroy();
  const discoverMs = performance.now() - t0 - setupMs;

  const incompleteReasons: string[] = [];
  // A Fusion Spell: activate it, then read the Fusion Monsters its resolution offers from the Extra Deck.
  let viaSpell: number[] = [];
  if (opts.fusionSpell) {
    const fusions = pool.filter((id) => env.db.get(id)![3] & TYPE.FUSION);
    const d = build(env, materials, fusions, opts, [opts.fusionSpell]);
    let acted = false;
    try {
      run(d, (m: any) => {
        if (m.type === M.SELECT_IDLECMD) {
          if (acted) return "STOP";
          const index = m.activates.findIndex((a: any) => a.code === opts.fusionSpell && a.location === LOC.HAND);
          if (index < 0) return "STOP"; // not activatable: nothing it can Fusion Summon
          acted = true;
          return { type: R.SELECT_IDLECMD, action: Idle.SELECT_ACTIVATE, index } as any;
        }
        if (m.type === M.SELECT_CHAIN) return { type: R.SELECT_CHAIN, index: null } as any;
        if (acted && m.type === M.SELECT_CARD && m.selects.length && m.selects.every((c: any) => c.location === LOC.EXTRA)) {
          viaSpell = m.selects.map((c: any) => c.code);
          return "STOP";
        }
      });
    } catch (e: any) {
      incompleteReasons.push(`fusion spell ${opts.fusionSpell}: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    errors.push(...d.errors.filter((e) => !e.startsWith("missing script")));
    d.destroy();
  }

  const unique = [...new Map(offered.map((o) => [o.code, o])).values()];
  const results: SummonResult[] = unique.map((o) => ({ code: o.code, method: methodOf(env.db.get(o.code)![3]) }));
  const listed = new Set(results.map((r) => r.code));
  for (const code of new Set(viaSpell)) if (!listed.has(code)) results.push({ code, method: "FUSION", via: opts.fusionSpell });

  if (opts.materials) {
    const max = opts.maxResults ?? 40;
    for (const [i, res] of results.entries()) {
      if (i >= max) { incompleteReasons.push(`materials replayed for ${max} of ${results.length} results`); break; }
      if (performance.now() > deadline) { incompleteReasons.push("timeout during material replay"); break; }
      // replay: the sole copy of this monster is enough, which keeps each replay cheap
      const d = build(env, materials, [res.code], opts);
      let acted = false;
      const r = run(d, (m: any) => {
        if (m.type === M.SELECT_IDLECMD) {
          if (acted) return "STOP";
          const idx = m.special_summons.findIndex((s: any) => s.code === res.code);
          if (idx < 0) return "STOP";
          acted = true;
          return { type: R.SELECT_IDLECMD, action: Idle.SELECT_SPECIAL_SUMMON, index: idx } as any;
        }
        if (m.type === M.SELECT_CHAIN) return { type: R.SELECT_CHAIN, index: null } as any;
      });
      res.materialPrompts = r.selections.filter((s) => s.phase === "PROCEDURE" && s.candidates.length && s.kind !== "SELECT_IDLECMD")
        .map((s) => ({ hint: s.hint, min: s.min ?? 0, max: s.max ?? 0, candidates: [...new Set(s.candidates.map((c) => c.code))] }));
      res.materialsUsed = r.messages.filter((m: any) => m.type === M.MOVE && m.reason & 0x8).map((m: any) => m.card);
      res.summoned = r.messages.some((m: any) => m.type === M.SPSUMMONED);
      d.destroy();
    }
  }
  return {
    materials, results, poolSize: pool.length, errors,
    complete: incompleteReasons.length === 0, incompleteReasons,
    timing: { setupMs, discoverMs, totalMs: performance.now() - t0 },
  };
}
