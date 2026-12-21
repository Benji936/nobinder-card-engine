// Removing a step in the middle of a combo: the answers after it are indices into lists the removal changes (one card
// fewer in the hand, a Synchro that is no longer in the Extra Deck…). Replaying them as they are can quietly pick another
// card. So each later answer is described by the card it chose (`wantOf`, on the prompt it answered) and looked up again
// on the new prompt (`remap`); null = that card is no longer offered there, and the combo stops before it.
import type { Answer, Prompt } from "./session.ts";

/**
 * Your own "chain an effect?" window that you may pass. Pulling a monster into the Extra Deck can open one the duel had not
 * offered (Yummy★Snatchy: "Synchro Summon using monsters you control" needs a Synchro to summon); the Extra Deck menu and
 * "Add and summon" pass it to get back to the Main Phase.
 */
export const optionalChain = (p: Prompt | null | undefined) => p?.kind === "SELECT_CHAIN" && !p.opponent && !p.msg.forced;

/** What an answer chose, by card. Answers without cards (yes/no, zones, positions) are kept as they are. */
export type Want = { kind: string; idle?: Key; one?: Key; many?: Key[]; option?: string } | { kind: string };
type Key = { code: number; loc: number; seq: number; desc?: string };

const LISTS: Record<string, string> = { summon: "summons", spsummon: "special_summons", activate: "activates", sset: "spell_sets", mset: "monster_sets", repos: "pos_changes" };
const keyOf = (c: any): Key => ({ code: c.code, loc: c.location, seq: c.sequence, ...(c.description != null ? { desc: String(c.description) } : {}) });
const unselectList = (m: any) => [...(m.select_cards ?? []), ...(m.unselect_cards ?? [])];

export function wantOf(p: Prompt, a: Answer): Want {
  const m = p.msg, kind = p.kind;
  if (a.t === "idle" && a.index != null && LISTS[a.action]) return { kind, idle: keyOf(m[LISTS[a.action]][a.index]) };
  if (a.t === "index" && a.index != null) {
    if (kind === "SELECT_CHAIN") return { kind, one: keyOf(m.selects[a.index]) };
    if (kind === "SELECT_UNSELECT_CARD") return { kind, one: keyOf(unselectList(m)[a.index]) };
    if (kind === "SELECT_OPTION") return { kind, option: String(m.options[a.index]) };
  }
  if (a.t === "indices") return { kind, many: a.indices.map((i) => keyOf(m.selects[i])) };
  return { kind };
}

/**
 * The index of the card `k` in `list`. Field zones are fixed places, so a field card must be in the same zone; elsewhere
 * (hand, Deck, GY, banished, Extra Deck) positions shift when another card comes or goes, and copies are alike.
 */
function find(list: any[], k: Key, taken: Set<number>): number {
  const field = k.loc === 4 || k.loc === 8;
  const ok = (c: any) => c && c.code === k.code && c.location === k.loc && (!field || c.sequence === k.seq) && (k.desc == null || String(c.description) === k.desc);
  return list.findIndex((c, i) => !taken.has(i) && ok(c));
}

/** `a` for the new prompt `p`; null when the card it chose is not offered (or the engine asks something else). */
export function remap(p: Prompt, a: Answer, w: Want): Answer | null {
  if (p.kind !== w.kind) return null;
  const m = p.msg;
  if ("idle" in w && w.idle && a.t === "idle") { const i = find(m[LISTS[a.action]] ?? [], w.idle, new Set()); return i < 0 ? null : { ...a, index: i }; }
  if ("one" in w && w.one && a.t === "index") {
    const i = find(p.kind === "SELECT_CHAIN" ? m.selects : unselectList(m), w.one, new Set());
    return i < 0 ? null : { ...a, index: i };
  }
  if ("option" in w && w.option != null && a.t === "index") { const i = m.options.findIndex((o: any) => String(o) === w.option); return i < 0 ? null : { ...a, index: i }; }
  if ("many" in w && w.many && a.t === "indices") {
    const taken = new Set<number>();
    for (const k of w.many) { const i = find(m.selects, k, taken); if (i < 0) return null; taken.add(i); }
    return { ...a, indices: [...taken] };
  }
  return a;
}
