// Deck-only (sim:open cards "deck"): the simulator plays with the deck's own copies and nothing else.
import type { LogEntry, SimSetup } from "./session.ts";

/** Why this setup (and log) isn't playable with the deck's cards alone; null when it is, or when it isn't deck-only. */
export function deckOnlyProblem(s: SimSetup, log: LogEntry[] = []): string | null {
  if (!s.deckOnly) return null;
  if (s.main.mode !== "list" || s.extra.mode !== "list" || s.extra.fusions) return "Deck-only needs a deck list";
  if (s.opponent.field.length || s.opponent.activate.length || s.opponent.hand?.length) return "Deck-only has no cards for the opponent";
  if (log.some((l) => l.adds?.length || l.extra?.length)) return "This combo brings in cards beyond the deck";
  const left = new Map<number, number>();
  for (const c of [...s.main.cards, ...s.extra.cards]) left.set(c, (left.get(c) ?? 0) + 1);
  for (const c of [...s.hand, ...s.field.map((p) => p.code), ...s.grave, ...s.banished, ...s.top]) {
    const n = left.get(c) ?? 0;
    if (!n) return `The deck has no copy of card ${c} left`;
    left.set(c, n - 1);
  }
  return null;
}
