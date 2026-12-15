// Effects that would use an Extra Deck monster the duel doesn't hold (Blue-Eyes Spirit Dragon: "Special Summon 1 LIGHT
// Dragon Synchro from your Extra Deck"; Rank-Up-Magic; Instant Fusion; Nadir Servant's "send 1 monster from your Extra
// Deck"). The sim keeps a small Extra Deck for speed, so these are found in a separate duel: replay the combo with every
// allowed Extra Deck monster pulled in on the last answer (or in the setup when there is none), list the activations the
// real prompt lacks, then start each one and read the Extra Deck cards it asks for (cost, target or summon).
import type { EngineEnv } from "./core.ts";
import { SimSession, type LogEntry, type SimSetup } from "./session.ts";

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
/** A duel replayed to `log`, kept between checks so the next one only plays the answers since. */
export interface Mirror { key: string; log: LogEntry[]; s: SimSession }

const same = (a: LogEntry, b: LogEntry) => JSON.stringify([a.answer, a.adds, a.extra]) === JSON.stringify([b.answer, b.adds, b.extra]);
export const fxKey = (a: any) => `${a.code}|${a.description}`;
const EDcards = (m: any) => [m.selects, m.select_cards, m.unselect_cards, m.selects_must].flatMap((a) => a ?? []).filter((c: any) => c?.location === 64 && c.controller === 0).map((c: any) => c.code);
const PICKS = new Set(["SELECT_CARD", "SELECT_UNSELECT_CARD", "SELECT_SUM", "SELECT_TRIBUTE"]);
/** Player 0's activations at an idle or chain prompt. */
export const activations = (s: SimSession): any[] =>
  !s.prompt || s.prompt.opponent ? [] : s.prompt.kind === "SELECT_IDLECMD" ? s.prompt.msg.activates : s.prompt.kind === "SELECT_CHAIN" ? s.prompt.msg.selects : [];

export interface FxOptions {
  /** Taken (set to null) when it matches the log's prefix. */
  holder?: { mirror: Mirror | null };
  key?: string;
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
  const fresh = o.fresh ?? ((s: SimSetup) => new SimSession(env, s));
  const last = log.at(-1), before = log.slice(0, -1);
  const build = (useMirror: boolean) => {
    if (!last) return fresh({ ...setup, extra: { ...ex, cards: [...ex.cards, ...pool] } });
    let s: SimSession;
    const m = o.holder?.mirror;
    if (useMirror && m && m.key === o.key && m.log.length <= before.length && m.log.every((l, i) => same(l, before[i]))) {
      s = m.s;
      for (const l of before.slice(m.log.length)) s.answer(l.answer, l.adds, l.extra);
      o.holder!.mirror = null;
    } else { s = fresh(setup); s.replay(before); }
    s.answer(last.answer, last.adds, [...(last.extra ?? []), ...pool]);
    return s;
  };

  let s = build(true);
  const inDuel = new Set([...ex.cards, ...log.flatMap((l) => l.extra ?? [])]);
  const p = s.prompt;
  // Witness of the Ancient ("place up to 3 Synchro Monsters from your Extra Deck"), Instant Fusion's pick…: the choice on
  // screen would also list monsters the duel doesn't hold
  if (p && !p.opponent && PICKS.has(p.kind) && p.kind === kind) {
    const targets = [...new Set(EDcards(p.msg))].filter((c) => !inDuel.has(c));
    s.destroy();
    return targets.length ? [{ code: p.source ?? p.msg.selects?.[0]?.code ?? 0, description: p.hint ?? 0, targets, via: "pick" }] : [];
  }
  // an optional trigger that needs them (Witness of the Ancient summoned with no Synchro to place): the engine asks "use it?"
  if (p && !p.opponent && p.kind === "SELECT_EFFECTYN" && kind !== "SELECT_EFFECTYN") {
    const out: ExtraFx = { code: p.msg.code, description: Number(p.msg.description), targets: null, via: "trigger" };
    o.progress?.([{ ...out }]);
    s.answer({ t: "yesno", yes: true });
    out.targets = readTargets(s).targets;
    s.destroy();
    return [out];
  }
  // a card that activates from the Extra Deck itself is one of the pulled-in monsters, not an effect that needs them
  const found = [...new Map(activations(s).filter((a) => !have.includes(fxKey(a)) && a.location !== 64).map((a) => [fxKey(a), a])).values()];
  const out: ExtraFx[] = found.map((a) => ({ code: a.code, description: a.description, targets: null, via: "activate" as const }));
  if (out.length) o.progress?.(out.map((f) => ({ ...f })));
  for (const [n, a] of found.entries()) {
    if (n) {
      await o.yieldEvery?.();
      if (o.stale?.()) break;
      s.destroy(); s = build(false); // each activation needs the duel before it: one more replay
    }
    const i = activations(s).findIndex((x) => fxKey(x) === fxKey(a));
    if (i < 0) continue;
    s.answer(s.prompt!.kind === "SELECT_IDLECMD" ? { t: "idle", action: "activate", index: i } : { t: "index", index: i });
    const r = readTargets(s);
    out[n].targets = r.targets;
    if (r.choice) out[n].partial = true;
    o.progress?.(out.map((f) => ({ ...f })));
  }
  s.destroy();
  return out;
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
