// Effects that would use an Extra Deck monster the duel doesn't hold (Blue-Eyes Spirit Dragon: "Special Summon 1 LIGHT
// Dragon Synchro from your Extra Deck"; Rank-Up-Magic; Instant Fusion; Nadir Servant's "send 1 monster from your Extra
// Deck"). The sim keeps a small Extra Deck for speed, so these are found in a separate duel: replay the combo with every
// allowed Extra Deck monster pulled in on the last answer (or in the setup when there is none), list the activations the
// real prompt lacks, then start each one and read the Extra Deck cards it asks for (cost, target or summon).
import type { EngineEnv } from "./core.ts";
import { SimSession, type LogEntry, type SimSetup } from "./session.ts";
import { heapOf } from "./history.ts";

/**
 * `targets`: the Extra Deck monsters it offers; null while not read yet (or the check stopped first); [] when it played
 * through without asking for one (it only counts or reveals the Extra Deck): the player then picks one.
 */
export interface ExtraFx {
  code: number; description: number; targets: number[] | null;
  /** The effect asked for a choice before its Extra Deck pick (which Xyz to rank up…): `targets` fit the engine's choice only. */
  partial?: boolean;
  /** How it is used: "activate" (idle / chain), "trigger" (an optional trigger the engine would ask about: answer yes),
   * "pick" (the current card choice would list these too: they only need to be in the duel). */
  via?: "activate" | "trigger" | "pick";
}

export const fxKey = (a: any) => `${a.code}|${a.description}`;
const EDcards = (m: any) => [m.selects, m.select_cards, m.unselect_cards, m.selects_must].flatMap((a) => a ?? []).filter((c: any) => c?.location === 64 && c.controller === 0).map((c: any) => c.code);
const PICKS = new Set(["SELECT_CARD", "SELECT_UNSELECT_CARD", "SELECT_SUM", "SELECT_TRIBUTE"]);
/**
 * The pulled-in monsters are loaded without their Synchro/Xyz/Link Summon procedure: at a Main Phase the engine tests every
 * procedure of every Extra Deck monster against the board (9.3 s → 0.5 s for 1,538 monsters on a 143-answer combo).
 * Their effects and summon conditions stay, which is what targets depend on.
 * shortcut: an effect that Synchro/Xyz/Link Summons (Crystron Halqifibrax, Formula Synchron) won't list pulled-in monsters;
 * the Extra Deck menu's board check (summons.ts) covers those summons.
 */
const noProc = new Set<number>();
const wrapped = new WeakSet<object>();
export function stubProcedures(env: EngineEnv) {
  if (wrapped.has(env)) return;
  const read = env.scripts;
  // a duel keeps the reader it was created with: wrap before the first one
  env.scripts = (name) => {
    const src = read(name), m = /^c(\d+)\.lua$/.exec(name);
    if (!src || !m || !noProc.has(+m[1])) return src;
    return `${src}\ndo local t=_G["c${m[1]}"] if t and t.initial_effect then local f=t.initial_effect t.initial_effect=function(c) local a,b,d=Synchro.AddProcedure,Xyz.AddProcedure,Link.AddProcedure local n=function(x) return Effect.CreateEffect(x) end Synchro.AddProcedure,Xyz.AddProcedure,Link.AddProcedure=n,n,n f(c) Synchro.AddProcedure,Xyz.AddProcedure,Link.AddProcedure=a,b,d end end end`;
  };
  wrapped.add(env);
}

/** Player 0's activations at an idle or chain prompt. */
export const activations = (s: SimSession): any[] =>
  !s.prompt || s.prompt.opponent ? [] : s.prompt.kind === "SELECT_IDLECMD" ? s.prompt.msg.activates : s.prompt.kind === "SELECT_CHAIN" ? s.prompt.msg.selects : [];

export interface FxOptions {
  /**
   * The caller's duel moved to these answers (the worker's own duel and History): it stays the caller's and is put back
   * to them afterwards by restoring memory, so the next check only plays the answers since.
   */
  at?: (log: LogEntry[]) => SimSession;
  /** A fresh session at step 0 (lets the worker hand over a warm spare). */
  fresh?: (setup: SimSetup) => SimSession;
  /** Called after each activation is read, with everything found so far. */
  progress?: (fx: ExtraFx[]) => void;
  /** Checked between activations (the caller yields there): true stops the check. */
  stale?: () => boolean;
  yieldEvery?: () => Promise<void>;
}

/** `kind`: the real duel's prompt kind (what it asks now, without the pulled-in monsters). */
export async function extraEffects(env: EngineEnv, setup: SimSetup, log: LogEntry[], have: string[], o: FxOptions = {}, kind = "SELECT_IDLECMD"): Promise<ExtraFx[]> {
  const ex = setup.extra;
  if (ex.mode !== "list") return []; // every monster is already in the duel
  const ban = setup.banlist;
  const mask = 0x4802000 | (ex.fusions ? 0 : 0x40); // Synchro/Xyz/Link, + Fusion when not already in
  const pool = [...env.db.rows.values()].filter((r) => !r[1] && r[3] & mask && (!ban || (ban[String(r[0])] ?? 3) > 0)).map((r) => r[0]);
  stubProcedures(env);
  const fresh = o.fresh ?? ((s: SimSetup) => new SimSession(env, s));
  const last = log.at(-1), before = log.slice(0, -1);
  // the duel before the last answer, then that answer with every monster pulled in. The memory at both moments is kept:
  // each further activation, and the caller's duel afterwards, come back by restoring it (~50 ms) instead of replaying
  // the combo (30 s+ on a long one) and answering with 1,500 more monsters again (~10 s at a Main Phase)
  const real = new Set([...ex.cards, ...log.flatMap((l) => l.extra ?? [])]);
  noProc.clear(); for (const c of pool) if (!real.has(c)) noProc.add(c);
  const heap = last && o.at ? heapOf(env) : null, own = !heap;
  let s: SimSession;
  if (!last) s = fresh({ ...setup, extra: { ...ex, cards: [...ex.cards, ...pool] } });
  else if (heap) s = o.at!(before);
  else { s = fresh(setup); s.replay(before); }
  const snap = () => ({ mem: heap!().slice(), js: s.saveState(), steps: [...s.steps], log: [...s.log] });
  const back = (m: ReturnType<typeof snap>) => { heap!().set(m.mem.length <= heap!().length ? m.mem : m.mem.subarray(0, heap!().length)); s.loadState(m.js, [...m.steps], [...m.log]); };
  const atBefore = heap && !own ? snap() : null;
  if (last) s.answer(last.answer, last.adds, [...(last.extra ?? []), ...pool]);
  let afterPool: ReturnType<typeof snap> | null = null;
  const done = <T,>(r: T): T => { if (atBefore) back(atBefore); else s.destroy(); noProc.clear(); return r; };
  const rebuild = () => {
    if (afterPool) return back(afterPool);
    if (atBefore) { back(atBefore); s.answer(last!.answer, last!.adds, [...(last!.extra ?? []), ...pool]); return; }
    s.destroy(); s = !last ? fresh({ ...setup, extra: { ...ex, cards: [...ex.cards, ...pool] } }) : fresh(setup);
    if (last) { s.replay(before); s.answer(last.answer, last.adds, [...(last.extra ?? []), ...pool]); }
  };
  const inDuel = real;
  const p = s.prompt;
  // Witness of the Ancient ("place up to 3 Synchro Monsters from your Extra Deck"), Instant Fusion's pick…: the choice on
  // screen would also list monsters the duel doesn't hold
  if (p && !p.opponent && PICKS.has(p.kind) && p.kind === kind) {
    const targets = [...new Set(EDcards(p.msg))].filter((c) => !inDuel.has(c));
    return done(targets.length ? [{ code: p.source ?? p.msg.selects?.[0]?.code ?? 0, description: p.hint ?? 0, targets, via: "pick" as const }] : []);
  }
  // an optional trigger that needs them (Witness of the Ancient summoned with no Synchro to place): the engine asks "use it?"
  if (p && !p.opponent && p.kind === "SELECT_EFFECTYN" && kind !== "SELECT_EFFECTYN") {
    const out: ExtraFx = { code: p.msg.code, description: Number(p.msg.description), targets: null, via: "trigger" };
    o.progress?.([{ ...out }]);
    s.answer({ t: "yesno", yes: true });
    out.targets = readTargets(s).targets;
    return done([out]);
  }
  // a card that activates from the Extra Deck itself is one of the pulled-in monsters, not an effect that needs them
  const found = [...new Map(activations(s).filter((a) => !have.includes(fxKey(a)) && a.location !== 64).map((a) => [fxKey(a), a])).values()];
  const out: ExtraFx[] = found.map((a) => ({ code: a.code, description: a.description, targets: null, via: "activate" as const }));
  if (out.length) o.progress?.(out.map((f) => ({ ...f })));
  if (found.length > 1 && heap && !own) afterPool = snap();
  for (const [n, a] of found.entries()) {
    if (n) {
      await o.yieldEvery?.();
      if (o.stale?.()) break;
      rebuild(); // each activation starts from the duel before it
    }
    const i = activations(s).findIndex((x) => fxKey(x) === fxKey(a));
    if (i < 0) continue;
    s.answer(s.prompt!.kind === "SELECT_IDLECMD" ? { t: "idle", action: "activate", index: i } : { t: "index", index: i });
    const r = readTargets(s);
    out[n].targets = r.targets;
    if (r.choice) out[n].partial = true;
    o.progress?.(out.map((f) => ({ ...f })));
  }
  return done(out);
}

/** Play on with the engine's default answers until a prompt offers Extra Deck cards (cost, target, summon). */
function readTargets(s: SimSession) {
  let choice = false;
  for (let step = 0; step < 40 && s.prompt; step++) {
    const m = s.prompt.msg, t = EDcards(m);
    if (t.length) return { targets: [...new Set<number>(t)], choice };
    if (!s.prompt.opponent && ((m.selects ?? m.select_cards ?? m.options ?? []).length > 1)) choice = true;
    s.answer({ t: "auto" });
  }
  return { targets: [] as number[], choice };
}

/**
 * Every Extra Deck monster the engine would let player 0 Special Summon at this Main Phase: the combo's duel with every
 * allowed monster pulled in on the last answer (with its summon procedure), read from MSG_SELECT_IDLECMD. The real duel
 * knows what a rebuilt board loses: locks ("cannot Special Summon from the Extra Deck, except…"), how monsters were
 * summoned (Salamangreat Almiraj: "1 Normal Summoned monster"), tokens, the Extra Monster Zone, changed Levels.
 * `at` moves the caller's duel to a log; memory and JS state are put back afterwards. [] when not at a Main Phase.
 */
export function extraSummons(env: EngineEnv, setup: SimSetup, log: LogEntry[], at: (log: LogEntry[]) => SimSession): number[] {
  const ex = setup.extra, heap = heapOf(env);
  if (ex.mode !== "list" || !heap) return [];
  const ban = setup.banlist, mask = 0x4802000 | (ex.fusions ? 0 : 0x40);
  const pool = [...env.db.rows.values()].filter((r) => !r[1] && r[3] & mask && (!ban || (ban[String(r[0])] ?? 3) > 0)).map((r) => r[0]);
  const read = (s: SimSession) => {
    // the pulled-in monsters can open a chain window the real duel lacks (Yummy★Snatchy: "Synchro Summon using monsters
    // you control" needs a Synchro to summon): pass it to reach the Main Phase menu
    for (let i = 0; i < 8 && s.prompt?.kind === "SELECT_CHAIN" && !s.prompt.opponent && !s.prompt.msg.forced; i++) s.answer({ t: "index", index: null });
    return s.prompt?.kind === "SELECT_IDLECMD" && !s.prompt.opponent
      ? [...new Set<number>(s.prompt.msg.special_summons.filter((c: any) => c.location === 64).map((c: any) => c.code))] : [];
  };
  const stubbed = [...noProc]; noProc.clear(); // summon procedures are the point here
  const put = (m: Uint8Array) => heap().set(m.length <= heap().length ? m : m.subarray(0, heap().length));
  try {
    const last = log.at(-1);
    if (!last) {
      const mem = heap().slice(); // the worker's own duel shares this memory
      const s = new SimSession(env, { ...setup, extra: { ...ex, cards: [...ex.cards, ...pool] } });
      try { return read(s); } finally { s.destroy(); put(mem); }
    }
    // as extraEffects: the caller's duel is left at the answers before the last one, restored from memory
    const s = at(log.slice(0, -1));
    const mem = heap().slice(), js = s.saveState(), steps = [...s.steps], kept = [...s.log];
    try {
      s.answer(last.answer, last.adds, [...(last.extra ?? []), ...pool]);
      return read(s);
    } finally { put(mem); s.loadState(js, steps, kept); }
  } finally { for (const c of stubbed) noProc.add(c); }
}
