# Combo simulator — POC

A first playable version of `docs/COMBO-SIM-PLAN.md`, desktop only, to try the features. Not production code.

## Run

```
npm run banlists        # once: public/data/banlists.json from vendor/LFLists (git clone https://github.com/ProjectIgnis/LFLists vendor/LFLists)
npm run dev             # then open http://localhost:5173/sim.html
```

## What works

One screen (2026-12-14 layout, mockup `mockups/v2/sim.html`):

- **Field + hand** take most of the screen (your side only). Cards that can act have a gold edge. Right-click (or click)
  a card, or the GY / banished / Extra pile, for the actions the engine allows right now, plus the card text.
- **The engine's question** sits between the field and the hand: chain responses, yes/no, options, card choice
  (filter; Deck copies shown once), unselect-card, sum, zones (glow on the field), position, declare card / number /
  Type / Attribute. Anything without a panel has "Let the engine choose".
- **Add to hand** (right side): search any Main Deck card and put it in your hand. It is not a step: the card rides on
  the last answer in the log (`LogEntry.adds`, applied after that answer and before the engine goes on, so the next
  prompt offers it), or on the starting hand when there is no answer yet. Undo, going back and saved combos keep it.
  Allowed when it's your move; greyed out over the format's limit (counting copies in hand, field, GY, banished — the
  Deck keeps its own copies). `scripts/probe-add.ts` checks it in Node.
- **Extra Deck**: the duel keeps a small Extra Deck (your list, empty by default) so each step stays under a second,
  plus every Fusion Monster the format allows (`extra.fusions`, on for new combos; they cost ~0.03 s per idle prompt):
  contact fusions show in the Extra Deck menu, the others only through Fusion Spells and effects. Combos saved before
  keep it off, because the Fusion Monsters change what some cards can do (Mausoleum of White's GY effect) and would cut
  their steps. The side search also adds Extra Deck monsters to the Extra Deck, not as a step.
- **Effects that use Extra Deck monsters you haven't added** (Blue-Eyes Spirit Dragon, Rank-Up-Magic, Instant Fusion
  in a combo without Fusions, Nadir Servant's "send 1 monster from your Extra Deck") are found automatically at each
  "Your move" and "Respond?", from the first one on (`src/engine/extrafx.ts`, run in a second worker). It replays the
  combo with every allowed Extra Deck monster pulled in on the last answer (in the setup before the first answer),
  lists every activation the real duel lacks, then starts each one with the engine's default answers until a prompt
  offers Extra Deck cards (cost, target or summon). Effects are listed as soon as they are found; their targets fill
  in one by one. Using one with up to 30 targets pulls them all in (`LogEntry.extra`) and activates it; with more,
  with targets not read yet, or when it asked for a choice first (which Xyz to rank up), you pick the monster.
- Speed: the first check replays the whole combo (~15 s for 37 answers); the worker then keeps a duel at the latest
  answer, so the next checks take ~1 s. Reading the targets of an effect after the first costs one more replay, and
  some effects are slow to read with ~2000 monsters pulled in (Nadir Servant: ~40 s); a check stuck longer than 8 s
  is dropped when you act. `scripts/probe-extra-fx.ts` checks five such effects.
  Opening the Extra Deck menu also checks every Extra Deck monster allowed by the format against your current board
  (`possibleSummons` in a separate duel, ~2 s) and lists the ones it could summon. Picking one puts it into the duel's
  Extra Deck (`LogEntry.extra`, not a step) and starts its summon. The check is approximate: face-up monsters in your
  Main Monster Zones (first 5), face-up Spells/Traps, non-monsters in hand and GY, their face-up monsters; it ignores
  positions, zones and Link arrows, so the real summon can still be refused (the card then stays in your Extra Deck).
- **Steps** along the bottom: a step is one game action (summon, activation, chain response, trigger used, end of
  turn); zones, positions, chosen cards and passes fold into it. Cancelling an action before it starts drops it. click one to look at the board there; acting from it drops the later steps. Undo
  (Ctrl+Z) keeps cards you added. "Save as combo" / "My combos" store everything in localStorage (`nbsim.v2`).
- **Top bar**: Format (banlist), Deck (every card ×1/2/3 or a .ydk list; Extra list or every monster; top of Deck),
  Seed (reroll). Changing them replays your steps; if the engine then asks something else, the steps stop there.
- **Opponent bar** above the field: floodgates (face-up on their field) and pre-turn cards (activated before your
  first action, e.g. Dimension Shifter). They never do anything else. You pass your own chain windows until the
  pre-turn cards are activated. Empty chain windows are skipped. The duel stops when turn 2 would start.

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
- No starting board / GY cards in this layout yet (the engine supports them: `SimSetup.field`, `grave`, `banished`).
- No NoBinder deck import yet (paste a .ydk instead). Desktop only.
