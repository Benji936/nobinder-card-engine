// The interruption map: where the cards in the opponent's hand could have been chained during your combo.
// The engine decides (session.ts records each opponent chain window that offered one of them); this only groups them by step.

type Span = { start: number; end: number };

/** Per step (group of engine steps), the opponent-hand cards the engine offered at least once, first offered first. */
export function stepWindows(steps: { windows?: { codes: number[] }[] }[], groups: Span[]): number[][] {
  return groups.map((g) => [...new Set(steps.slice(g.start, g.end + 1).flatMap((s) => (s.windows ?? []).flatMap((w) => w.codes)))]);
}

/** For each card of the opponent's hand (in that order, once), the steps where it could be chained. Step 0 is the turn start. */
export function windowSummary(perStep: number[][], hand: number[]): { code: number; steps: number[] }[] {
  return [...new Set(hand)].map((code) => ({ code, steps: perStep.flatMap((codes, n) => (codes.includes(code) ? [n] : [])) }));
}

/** "Ash Blossom & Joyous Spring" → "Ash Blossom", "Nibiru, the Primal Being" → "Nibiru": the part before " & " or ",". */
export const shortName = (name: string) => name.split(/ & |,/)[0].trim() || name;
