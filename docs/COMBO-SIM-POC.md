# Combo simulator — POC

A first playable version of `docs/COMBO-SIM-PLAN.md`, desktop only, to try the features. Not production code.

## Run

```
npm run banlists        # once: public/data/banlists.json from vendor/LFLists (git clone https://github.com/ProjectIgnis/LFLists vendor/LFLists)
npm run dev             # then open http://localhost:5173/sim.html
```

## What works

- **Setup**: hand (≤ 10), starting board on the MR5 mat (any zone, ATK / DEF / Set), GY, banished;
  banlist (2026.10 TCG / OCG / Worlds / Traditional, or none) caps copies and flags setup cards over the limit;
  Main Deck = every Main Deck card ×1/×2/×3 (capped by the banlist), or a pasted .ydk list with "Draw 5" (seeded);
  Extra Deck = your list, or every Extra Deck monster ×1 (slow, see below);
  opponent floodgates placed face-up; cards the opponent activates before your first action; seed + reroll; cards on top
  of the Deck (turns shuffling off, `DUEL_PSEUDO_SHUFFLE`). "Load the example" fills a Snake-Eye / Fiendsmith hand.
- **Play**: one real OCGCore duel (`src/engine/session.ts`) that stops at every prompt for you. Panels for idle actions
  (grouped by card, Extra Deck summons apart), chain responses, yes/no, options, card choice (filter; Deck copies shown
  once), unselect-card, sum (running total), zones (glow on the mat), position, declare card / number / Type /
  Attribute. Anything without a proper panel has "Let the engine choose". Chain stack, GY / banished drawers, log of
  every step with the engine's events.
- **Undo** and **Try something else here** on any step: the log is replayed into a fresh duel (a warm spare duel is
  kept ready). Lines are saved in localStorage; the Lines view shows the tree and compares two boards.
- Opponent: never acts. Pre-turn cards are activated at its first chain window; you pass your own windows until
  they are (Dimension Shifter fires in your Draw Phase and you may respond with Called by the Grave).
  Empty chain windows are skipped. The duel stops when turn 2 would start.

## Measured (Node 22, this machine, `npm run spike:sim`)

| Setup | Build | One idle prompt |
|---|---|---|
| Main ×1 (12,054), no Extra | 2.0 s | ~0.2 s |
| Main ×3 (36,172), 9-card Extra | 2.5 s, ~330 MB RSS | ~0.8 s |
| Main ×1, every Extra monster ×1 (2,175) | 2.4 s | ~1.8 s → 3.3 s as the turn goes on |
| Main ×1, every Extra monster ×3 (6,525) | 2.9 s | over 5 minutes, stopped |

So "every Extra Deck monster ×3" is not usable with this engine as is: every idle prompt checks every Extra card's
summon procedure. The POC offers your own Extra list (default) or all ×1 with a warning.

## Known gaps

- Reordering (SORT_CARD / SORT_CHAIN) only keeps the engine's order; counters use the engine's choice.
- Cancelling a selection mid-procedure is not offered.
- Many chain windows ask "Respond?" whenever you hold a quick card (Called by the Grave); no auto-pass setting yet.
- Hint titles use a small built-in list of system strings; other prompts fall back to the card name.
- Floodgate Traps placed face-up are untested per card (plan §4.1); use "activated before your first action" for Traps.
- No NoBinder deck import yet (paste a .ydk instead). Desktop only.
