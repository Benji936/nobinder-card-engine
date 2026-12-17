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
- **Undo, going back to a step, adding a card** don't replay the combo: the whole engine state (OCGCore + Lua) is in
  the wasm memory, and `src/engine/history.ts` keeps one copy of it plus, between recorded answers, a sparse XOR delta
  of the words that changed (usually < 2 MB per answer; a Lua garbage collection can touch ~60 MB once; deltas are
  capped at 300 MB, the oldest go first). The worker's replay op moves the duel to the longest prefix it already played
  and plays only what differs: undo ~0.1-0.8 s (was the whole replay, ~10-15 s for 37 answers); adding a card = one
  answer. A setup change (seed, format, Deck, opponent) still builds a new duel. After each move the restored board is
  hashed against the recorded one; a mismatch rebuilds (console warning). `scripts/probe-history.ts` checks 10 moves
  against fresh replays. Relies on ocgcore-wasm 0.1.7 internals (`Symbol.for("OcgCoreInternal")`): without them it
  falls back to replaying.
- **Animations** (`src/sim/anim.ts`), only after an answer: each card that moved flies from its old place to its new
  one (greyed to the GY, fading when banished, shrinking back into the Deck/Extra Deck), summons flash their zone,
  activations pulse the card, flips and Sets turn. Faster when one answer moves many cards; off with reduced motion.
- **Refill Deck** (new combos, `main.refill`): the Deck holds 1 copy of each card and the next copy goes to the bottom
  whenever one leaves (search, draw, mill), up to the copies setting / banlist. ~3x faster answers (170 vs 520 ms for a
  search). Limit: one effect taking two copies of the same card at once finds one. Older combos keep 3 real copies.
- **Extra Deck check also covers triggers and card choices**: an optional trigger the pulled-in monsters would enable
  (Witness of the Ancient summoned with no Synchro to place) is offered and answered "yes" after the pull; a card choice
  that would list more Extra Deck monsters (Witness placing up to 3 Synchros) offers them, several can be picked.
- Many targets (more than 30) open a grid of the monsters (images, filter, pick any number) and only the chosen ones are
  added. Adding all 502 Synchros for Witness of the Ancient made each later answer take 3-46 s: at every "your move" the
  engine tests the summon of every Extra Deck monster against the field.
- The Extra Deck menu shows its monsters as images (board `extraCodes`), and the board-check list has thumbnails.
- Undo bug fixed: a seek now always writes the recorded copy back first. Board queries after recording change ~30
  words, and XOR-ing deltas on top of them corrupted the duel ("memory access out of bounds", intermittent).
- **Speed of one answer** is the engine's own work over the universal Deck (~36k cards at ×3): 0.2-1.7 s. ×1 would be
  ~4× faster but loses searching a second copy. New combos only get cards released in the format's region (no
  OCG-only card in TCG; Worlds keeps both).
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

## UX pass (2026-12-15)

- **One card tile everywhere.** Searches, materials, tributes, sums, chain responses, Witness-style choices and the Extra Deck grid all use `tile()` / `tileGrid()` in `src/sim/main.ts`: image, name, where the card is, an optional effect line. Chosen = gold edge + check + order number (not colour alone), a filter past 12 cards, an 80-card cap, Confirm in the header.
- **One-at-a-time choices (SELECT_UNSELECT_CARD)** are picked like any other choice and sent in a row on Confirm (`sendUpicks`): each card is found again by `code@loc.seq` before each answer, then Finish if the engine allows it. The log format is unchanged.
- **Remove a step:** ✕ on a step. `src/engine/remap.ts` describes each later answer by the card it chose (`wantOf`) and finds it again on the new prompt (`remap`, tests in `tests/remap.test.ts`); field cards must stay in their zone. The worker's `remap` op replays up to the first answer whose card is no longer offered; the toast says which, and its Undo puts everything back. Added cards move to the answer before, as with undo.
- **Preview:** hovering (or keyboard-focusing) any card with `data-code` shows a large image and its text beside it; touch keeps using the menu. Cards lift slightly on hover.
- **Layout:** larger field cards, a crowded hand overlaps, GY and banished piles show images, tokens show their name instead of a broken image.

## Card dialogs and faster checks (2026-12-15)

- **Deck, GY, banished and Extra Deck** open one dialog (`renderPile`), with the same tiles as every card choice: "You can act now" (one action runs on click, several open a small menu), "Also summonable with this board" (Extra Deck: adds it, then you summon it), and every card in the pile, with one filter for all of it. Esc or Close shuts it and focus goes back to the pile.
- **Effects that need Extra Deck monsters** are listed as the same tiles; the picker opens below them.
- **Effects check speed** (`src/engine/extrafx.ts`, measured on a 143-answer combo, `scripts/time-fx-warm.ts`):
  - The fx worker keeps its own duel and History. A check moves it to the answers before the last one, takes a copy of memory, answers with every monster pulled in, and puts memory back afterwards. Further activations restore the copy taken after the pull. Before, every check replayed the whole combo (~38 s) and the main thread killed checks past 8 s, so on a long combo they restarted cold each step.
  - Pulled-in monsters (not the ones in the duel) load without their Synchro/Xyz/Link Summon procedure (`stubProcedures`): at a Main Phase the engine tested every procedure against the board, 9.3 s → 0.5 s for 1,538 monsters, same activations found. Effects that Synchro/Xyz/Link Summon won't list pulled-in monsters; the board check covers those summons.
  - Result: a check takes 0.6–2.3 s after the first one (which replays once).
- **Board summons check** runs in the fx worker (the duel you play never waits for it) and is cached per combo state. See below: it now reads the real duel.
- **One-at-a-time choices** (SELECT_UNSELECT_CARD: Synchro materials, Witness of the Ancient) send each click at once again: what the engine offers next depends on the cards already chosen (a Synchro offers its non-Tuners only once the Tuner is in), so buffering picks hid them. Chosen cards stay marked, a click takes one back, Confirm finishes.
- **Older combos → refill Deck:** the Deck popover offers "Switch to the faster Deck" for combos made with every copy in the Deck. `toRefill` rebuilds the steps with `refill: true` through the worker's `remap` op (answers matched by card) and only saves when every answer fits; the toast has Undo. The user's 123-answer combo: all answers kept, opens in 11 s instead of ~33 s.

## Extra Deck check on the real duel, restrictions shown (2026-12-15)

- **Audit** of the user's 137-answer combo (`summons.ts` board rebuild vs. the duel itself, at every Main Phase): the rebuild missed monsters and listed forbidden ones. It lost how monsters were summoned (Salamangreat Almiraj needs a *Normal Summoned* monster: missed from step 4), tokens and the Extra Monster Zone (`slice(0, 5)`; at answer 123 it missed all 12 real options and listed 183 others), and every lock (at answer 78: 137 listed, 44 allowed; at the end: 146 listed, 0 allowed).
- **`extraSummons`** (`src/engine/extrafx.ts`) replaces it for the Extra Deck dialog: the fx worker's duel moves to the answers before the last one, answers it with every allowed monster pulled in *with* its summon procedure, reads MSG_SELECT_IDLECMD's `special_summons` from the Extra Deck, and restores memory. Same engine answer as the real summon, so locks, summon history, tokens, zones and changed Levels all count. ~6 s at the latest step of that combo, ~9 s moving to an earlier one (cached per combo state). Tests: `tests/extrasummons.test.ts` (Almiraj after a Normal Summon; Vanity's Fiend → nothing). `possibleSummons` stays for the API and scripts.
- **Restrictions on you** ("cannot Special Summon DARK monsters from the Extra Deck", "…except Synchro Monsters"): `SimSession` tracks the scripts' player hints (MSG_PLAYER_HINT desc add/remove, kept in `saveState` so History restores them); the strip under the opponent bar shows each once with the card(s) that caused it. Only restrictions a script announces this way appear; one that is a card's own continuous effect (it stays on the field) does not.

## Field, search panel, undo animation, auto position (2026-12-15)

- **Defense monsters** are the same card turned 90°: `.cardbtn.def` is card-height wide and card-width tall, its image rotated inside it, and its zone turns with it (`.z:has(> .cardbtn.def)`). The mat's Monster Zone columns are a card height wide so a turned card fits; `--card-h` (now set on `.table`) is the smaller of the height budget and the width budget (2 card widths + 5 card heights beside the search).
- **Search panel folds** like the deck builder's: the chevron in its head (or Esc inside it) folds it to an "Add to hand" tab on the right edge; the tab opens it again and focuses the search. The field takes the column. Remembered in `localStorage` `nbsim.ui` (view settings only, apart from the combos in `nbsim.v2`).
- **Going back animates:** undo and clicking an earlier step fly the dropped steps' cards back where they came from (`rewind` in `src/sim/anim.ts`: the moves and draws, last first, from/to swapped; a Defense card turns back while it flies). Only when the new steps are the start of the old ones (same answers), so opening another combo or changing the setup still jumps. Off with `prefers-reduced-motion`, like the forward animation.
- **Summon position: Auto** (top bar, remembered): a position question is answered for you, face-up Attack, else face-up Defense, else what is allowed. Not while a Normal Summon is being made (no SUMMONING event yet in the step that started with it), so cards that may be Normal Summoned in Defense still ask. The answer goes in the log like a clicked one, so replays never depend on the setting; a toast names the position picked.

## Design polish: top bar, narrow windows, states (2026-12-15)

Critique first (in-app browser at 1440×900, 1024×768, 390×844 with the example hand; `impeccable detect` flagged only the striped card back, which is intended), then fixes in priority order. Same look, same behaviour; CSS mostly, three small markup/JS touches.

- **Top bar fits:** at 1440 its content was 1,717 px wide, so "My combos" and "Save as combo" were off-screen. The action buttons never shrink now; the Deck label shrinks first (ellipsis, full text in its tooltip), then the status (tooltip too). Below 1280 the brand's subtitle goes, below 1100 the brand and the Format/Deck labels go ("Summon position" → "Summon") and the bar scrolls sideways if it must; on a phone the actions come first (Undo shows its icon, its name stays for screen readers) and the context chips follow.
- **Field no longer blows out:** the hand's fixed 180 px side padding gave the table a 918 px minimum, so below ~1100 px the mat sat off-centre and was cut, and the hand slid under the search. Tracks are `minmax(0, 1fr)`, the hand scrolls sideways when it has to, and below 1180 its label moves above it.
- **Narrow windows:** below 900 px the search is a drawer over the field (same chevron, edge tab, Esc, remembered state); hand cards get smaller. Below 600 px the mat's card size follows the width (6 px gaps), the steps label column goes, the pile counts get smaller, and the edge tab is an icon at the bottom right. Card menu, popovers and the card preview are at most the window width minus 16 px.
- **States:** hover on the gold button, chips, filter pills, segmented buttons, "+ Floodgate", link buttons, steps, list buttons, toast action; a 1 px pressed give on buttons; `cursor: progress` while the engine works; the edge tab sits under the card lists and dialogs instead of over them.
- **Native surfaces:** `color-scheme: dark` (native selects and scrollbars were light), themed placeholder, selection, caret, accent colour and thin scrollbars.
- **Focus and touch:** the focus ring inside the segmented control was clipped (now inset); a step's remove button is always shown where there is no hover and has a larger hit area.
- **Icons and numbers:** the chosen-tile check and the remove-step cross are drawn (SVG) instead of ✓/✕ characters; seed, counts, ATK/DEF, step numbers use tabular figures. Card-pick dialog titles use the condensed heading face.
- Reduced motion was already covered (CSS turns animations off, `anim.ts` skips flights); unchanged.

## Extra Deck menu and adding a card: where the time went (2026-12-15)

Measured on the 37-answer Spirit Dragon combo (`scripts/fixtures/spirit-dragon-log.json`, Deck ×3), browser on `[::1]`, Main Phase after answer 32.

- **Summons check** (`extraSummons`): 3.3–3.7 s warm in the browser (3.9 s in Node, `scripts/time-summons.ts`), ~17–21 s the first time (the fx worker replays the combo once). Of a warm check, ~3.0 s is the engine answering with 1,538 monsters pulled in: loading them ~0.3 s, the chain windows on the way ~0.6 s, and the Main Phase testing every summon procedure ~2.4 s (about 2.7 ms per monster, spread evenly over Synchro, Xyz and Link: no few expensive cards to skip). Moving the duel, copying memory and restoring it are ~150 ms. That engine time can't shrink without testing fewer monsters, and any filter before the engine could drop one it allows, so the check itself is unchanged and the results are the same.
- **What changed:** the menu no longer waits for it. After the effects check for a Main Phase finishes, the main thread waits 1 s and, if you haven't acted, asks the fx worker for the summons check (`summonsFor` in `src/sim/main.ts`). Results are kept per [setup, answers] (64 states), so going back to a step reuses them, and a check still running is shared: before, every redraw of the dialog (typing in its filter) before the result came back posted another 3 s check. Opening the Extra Deck menu: **3,452 ms → 37 ms** once the check has run (same 54 monsters). Opened sooner, it waits only for what is left. Cost: ~3 s of fx-worker time per Main Phase you stop at; an effects check asked for during it waits for it.
- **Adding a card** (search → hand, or pulling an Extra Deck monster in) re-answers the last answer with the card: the worker restores memory to before it and plays it again. Of ~690 ms in the worker, ~400 ms was History recording that answer (an XOR delta over the 150 MB heap), done before the reply. Now `goTo(…, defer)` leaves that point to after the reply is delivered (`recordLast`, run on a timer or before the next request). The first build of a combo also records the answer before the last one (it recorded every 4th), so the first add no longer plays up to 4 answers. Worker: **690 ms → 290 ms**; in the page, click to board: **749 / 730 / 755 / 461 ms → 489 / 463 / 512 / 280 ms**. The rest is the engine answering again (~250 ms) and moving memory.
- **Not changed:** adding a card before your first answer changes the setup (the hand is built before the Deck, and its copies count against the Deck's), so the duel is rebuilt: ~1.9 s with the refill Deck, ~3 s with ×3.

## Newest card data, format vs banlist (2026-12-15)

- **Data refresh**: `vendor/BabelCDB` → 4eb7152 and `vendor/CardScripts` → 87253b3 (both 1 commit ahead, `git pull`), then `npm run data`. The real gap was the build: it read only `cards.cdb` + `release-*.cdb`, so everything in `prerelease-*.cdb` was missing. `scripts/build-data.py` now also reads `prerelease-*.cdb` (not the rush one; released DBs win on a duplicate id). Scripts for those cards were already in `CardScripts/pre-release` (same build). Result: 14,917 → 15,162 cards (+245): 18 TCG prerelease cards (ot 258, e.g. Kumenyo, the Nine-Hued Deer; Angelechy Castellan; Audhumla, Progenitor of the Frozen Expanse; Nahar-Dex, Driver of the Seven Swords), 223 OCG prerelease cards (ot 257, e.g. Exodia the Obliterator; Blue-Eyes Ultimate Dragon, the God-Surpassing Servant), 4 cards the DB re-id'd. 0 effect cards without a script. A rebuild needs `git -C vendor/LFLists fetch --unshallow` once (below).
- **Banlists**: `scripts/build-banlists.py` now reads LFLists' git history: the last 8 TCG and 8 OCG lists plus the current Worlds and Traditional (18 lists), each with a `format` field. LFLists has no Master Duel list and no Genesys point list, so neither exists in the data.
- **Format dialog**: pick the format (TCG / OCG / Worlds / Traditional), then the banlist within it (newest marked "latest"). The top-bar chip reads "TCG – banlist 2026.10". Master Duel and Genesys show as disabled buttons saying there is no list. Genesys is points-based; it is not faked. Stored value is still the list name (`banlistName`), so saved combos keep working.
- **Stale TCG region in BabelCDB (2026-12-17)**: the TCG and Traditional formats build the every-card Deck (and the every-monster Extra Deck) from cards whose `ot` has the TCG bit. BabelCDB (4eb7152, still so upstream at bfbb635) marked 198 cards from TCG sets released Sep–Dec 2026 as OCG-only, e.g. Deep-Eyes White Dragon, the Blue Abyss (67886895, Magnificent Maestros, TCG 2026-11-12), so Glitch Clutch Nullgainer's search couldn't find it in TCG. `npm run data` now adds region bits from YGOPRODeck release dates (a date on or before the build date; bits are only added, alternate artworks follow their original) and logs the corrections. YGOPRODeck is fetched once at build time into `vendor/ygoprodeck/cardinfo.json` (git-ignored; delete it to refresh), never by the app. After: OCG-only 620 → 422, TCG-only 41 (unchanged). The search panel still marks cards the format's Deck leaves out ("Not in your TCG Deck"). 37 TCG/OCG cards are in no BabelCDB database and have no CardScripts script (mostly the OCG set of 2026-10-31: Winter Raven, Sun God, Rikka): not added.
- Not checked: that prerelease cards behave correctly when played (only that they load and are searchable/addable); older banlists were not compared against official PDFs.

## Forward animation along the steps (2026-12-16)

- **What:** going to a later step of the same line (Next button, →, clicking a later step, "Back to the latest step") flies the cards the skipped steps moved, in the order they happened, from where they were to where they end up: the mirror of the reverse flight on undo. Reduced motion skips it (same `reduced()` check as `capture`/`play`).
- **Reusable:** `forward(prevSteps, nextSteps, max = 16)` in `src/sim/anim.ts` returns the events to animate, or `[]` when `prevSteps` is not a prefix of `nextSteps` (compared by answer). Feed them to `capture` (before the new board is drawn) and `play`, as `rebuild()` does. The coming Show mode can call it step by step.
- **Only along the same line:** `rebuild()` animates forward only when `goingForward` was set by the callers above, so opening another combo, a setup change, remove-step or its Undo never fly cards.
- **Many steps at once:** only the last 16 moves/draws are animated (`max`), and `play` already speeds up past 8 moves, so a long jump stays about a second.
- **Known limit:** start rects of later moves are read from the board before the jump, like a multi-step answer; in a long jump a card that only exists after an earlier skipped step may start from a nearby zone or not fly.
- **Checked:** own Vite on `[::1]`, one Normal Summon: back to Start flies the card back, Next flies it out again, Next disables at the latest step, no flights left behind. Not checked: a long multi-step jump and `prefers-reduced-motion` in a browser (the in-app pane doesn't tick animations until a screenshot is taken); `npm test` and `tsc` pass.

## Show mode: play the combo back (2026-12-16)

- **Show** (top bar, play icon) plays the combo from Start without the editing tools: the field, hand, opponent strip and restriction strip stay; the top bar, search, prompts/dialogs, card menus, step list (with its remove buttons), "+ Floodgate" and the hand's hint are hidden, and card clicks/right-clicks do nothing (hover still previews a card).
- A bar at the bottom shows the step's caption (same label as the step list, "Step n of N", "· end" on the last), a thin progress line, previous / play-pause / next, speed 0.5× / 1× / 2× (time on each step: 1.8 s at 1×, after the step is drawn) and Exit. Keys: ←/→ step (and pause), Space play/pause, Esc exits. At the end it stays on the final board; Play there starts over from Start.
- It only moves `viewAt`, like clicking a step: entering remembers it, exiting puts it back (so the editor is on the same step), and the log is never changed. Storage writes are the ones stepping in the editor already makes (`rebuild` saves `work`; only `updated` changes). Entering and leaving jump without flying cards back (`rebuildStill`).
- Animation: a step forward plays the moves of the steps in between with `capture`/`play` from `anim.ts` (the events come from `fullSteps`, the board on screen is the "from"); a step back uses `rebuild`'s rewind. The forward call sits in `showGo` (`src/sim/main.ts`), marked as the hook for the forward-step animation from the parallel work. `prefers-reduced-motion`: no flights, plain step changes (checked: 0 flying cards with it on, 12 with it off over the same 4 steps).
- Checked on `[::1]` at 1440×900, 800×600 and 375×812 with a 9-step combo opened from My combos: plays to the end, controls and keys work, exit returns to the same step with `nbsim.v2` identical apart from `work.updated`.

## Turn buttons in the corner, questions in a dialog (2026-12-16)

- **No "Your move" bar.** Idle shows only **End the turn** (and Battle Phase when the engine offers it; in the Battle Phase, Main Phase 2 + End the turn) in `#turn`, the top-right corner of the field. It shares the opponent row as a second grid column (`.table` is `minmax(0, 1fr) auto`), so it never overlaps the opponent chips, the restrictions strip below or the search on the right. Show mode hides it. The bar's "N card(s) can act" line is gone: the gold edges and the hand hint already say it.
- **What the bar carried that still matters** stays in the docked `#ask` strip under the field, which is now hidden when empty: engine errors, "You're looking at step N" + Back to the latest step, the Extra Deck effects line at idle, and "Your turn is over".
- **Questions open as a modal** (`#dlgwrap` / `#dlg`, outside `.app`): activate? Yes/No, Respond? chain windows, card/target picks, options, positions, numbers, types, card names, ordering. Dimmed backdrop (board stays readable), `.app` goes `inert`, focus moves to the first answer and Tab cycles inside; a redraw of the same question (picking a card) keeps focus on the same control. Esc presses Cancel where the question has one (`data-cancel`), otherwise does nothing (the engine needs an answer). ←/→ stay ignored inside it, as in dialogs before. The steps list and Undo button are behind the backdrop, so the dialog has an "Undo the last step (Ctrl+Z)" link (shown when there is a step to undo); "Back to the latest step" moves into the dialog when you are looking at an earlier step. Card hover preview works from its tiles (the preview sits above it). Width 560px, 880px for tile grids; 12px margins on phones. z-index 38: over the search drawer, under pop/menu/preview.
- **Zone choice stays docked, without a backdrop**: you answer it by clicking the glowing zones, which a modal would cover. It is the compact non-blocking variant: the strip under the field with "Any zone".
- **Implementation:** `setDlg(prompt, html)` / `setDlg(null)` in `src/sim/main.ts`; `renderAsk()` decides dialog vs strip. Vite doesn't watch `.claude/` (see `vite.config`), so a dev server started inside a worktree there must be restarted to see edits.
- **Checked** on own Vite `[::1]` at 1440×900 and 375×812: Respond? chain windows, Use the effect? Yes/No, card pick (keyboard pick keeps focus, Confirm enables), zone choice by clicking a zone, ← to an earlier step and back, Show mode (turn buttons/dialog/strip hidden, Esc restores), Auto position (Special Summon placed without a dialog). Not checked: Cancel via Esc (no cancellable question reached), the card-name combobox inside the dialog, an engine error shown in the dialog.

## Pile viewer and card picks: one fan (2026-12-16)

- **What:** concept D "Fan + tray" (mockups on `claude/sim-pile-mockups-3cbf3c`, `mockups/pile/d-fan.html`) replaces the old tile viewer. The Deck, GY, banished and Extra Deck viewer and every choose-N-cards prompt (SELECT_CARD / TRIBUTE / SUM / UNSELECT_CARD) open the same modal (`#dlgwrap` / `#dlg`, class `fanmode`): all cards overlap in one fan along the bottom; pointer hover or ←/→ riffles; the current card shows large above with its **full card text** (type line, Level/Rank/Link · Attribute · ATK/DEF, Pendulum scale; effect / Spell / Trap text, scrollable when long), where it is, and what you can do with it.
- **Piles:** tabs with counts switch piles without closing. GY / banished keep their order, newest at the left, labelled Newest / Oldest ("2 of 5 · 1 sent after it"). Extra Deck: "Summonable now" (the engine's own offers, gold mark) first, then "Not in your Extra Deck" from the real-duel summons check (`summonsFor`, cached; while it runs a dashed "Checking…" card sits in its place and the fan redraws when it lands; Add and summon = the old pull), then Fusion / Synchro / Xyz / Link. Deck: a real deck list stacks copies ×N grouped Monsters / Spells / Traps (new `deckCodes` on the board, only when the Deck holds ≤400 cards); the every-card Deck shows a one-line note in a short dialog. Actions (activate, summon…) are buttons by the big card, one per offer with its effect line; Enter on a fan card runs the first. Group jump buttons under the text. The backdrop or Esc closes.
- **Picks:** the question is the dialog title (with its source card), the footer has what's asked, Undo, Let the engine choose, the count and Confirm (Cancel where the engine allows it). Candidates are grouped Hand / Field / GY / Banished / Deck…; Deck copies stack ×N (one copy can be chosen; picking two copies of the same Deck card isn't offered). Space or a click chooses; chosen cards rise with a gold edge and fill numbered slots by the big card (click a slot to unselect). Once the maximum is chosen the rest grey out. SELECT_SUM shows each card's amount. Chain responses, options, the Extra Deck "effects that need monsters you haven't added" line and its pickers keep the old tiles.
- **Keys:** ←/→ riffle (anywhere in the dialog but the filter), Home / End / PageUp / PageDown on a card, `/` filter (narrows the fan; Enter goes to the first match; Esc empties it, a second Esc closes), Space chooses, Enter acts, Tab cycles inside. The editor's ←/→ step keys stay off while it's open (it is a dialog). A mouse wheel scrolls the fan sideways. The hover preview (`peek`) doesn't open over fan cards (the big card is there).
- **Phone (≤640px):** full screen; header = title + 44px close, tabs full width, filter; big card (120px) beside name/actions, text and slots below in one scroll; the fan swipes; footer wraps to what's asked + count, then Undo / Let the engine choose / Confirm (44px).
- **Reduced motion:** the global rule drops the rise/width transitions; the fan's smooth scroll is turned off too.
- **Code:** `fanBody` / `fanFocus` / `fanInfo` / `renderPile` in `src/sim/main.ts` (`renderAsk` builds the pick version; `setDlg` takes a key, `pile:<loc>` for piles, and focuses the current fan card when a dialog opens); CSS under "the card fan" in `src/sim/sim.css`; `#pile` is gone from `sim.html`.
- **Checked** on own Vite `[::1]` at 1440×900 and 375×812 (existing 5-step combo on that origin): GY (timeline, ←/→, End, Enter activates WANTED from the GY), its target pick (Space, slot, Confirm, phone layout), Extra Deck (summonable-now group from the check, the "Checking…" state at an earlier step then the redraw, filter `/` + type + Enter + Esc×2, focus back on the pile), the every-card Deck note, a Deck search pick of 1 (Charge of the Light Brigade: greys the rest once chosen), hover riffle, Show mode start/Esc, ←/→ steps after closing. `npm test` and `tsc` pass. Not checked: a real deck list (×N stacks in the Deck tab), a multi-card pick (2+ slots), SELECT_SUM / UNSELECT_CARD (Synchro materials), Cancel on a cancellable pick, Auto position (no Special Summon reached; its code path is unchanged), reduced motion in the browser.

## Chain responses, options and Extra Deck pickers in the fan (2026-12-16)

Every card question now uses the fan dialog from the section above; the old tile grid (`tile` / `tileGrid` / `.cgrid`) is gone.

- **Respond? (SELECT_CHAIN):** each card you can chain is a fan card (grouped by where it is); its action is "Chain it" (or "Activate" when forced) with the effect line under it. The current chain sits in the notes above. Footer: Don't respond. Esc does nothing here (there is no cancel; you answer or Don't respond), same as before.
- **Yes/No (SELECT_EFFECTYN / SELECT_YESNO) with a card:** a compact dialog: big card, full text, Yes (gold, Enter) / No. With one card there's no fan strip (`solo`: the strip is `hidden`, focus starts on the first action).
- **Options (SELECT_OPTION) tied to a card:** the same compact dialog, one plain button per option (none is the default, so Enter only focuses the first). **Options with no card stay a plain button list** in the docked question: there's nothing to show in a big card, and a fan of one blank card would only add a click.
- **Extra Deck effect pickers:** the effect list under a question is now `.opt` rows (art + "name: effect" + what it does). Choosing which Extra Deck monsters to bring in opens a multi-pick fan (grouped by kind, `/` filter over 8), Back (Esc) returns to the question, "Bring in N and use/choose" goes on. Unknown or very large target lists (`partial`, or over 800) keep the search box.
- **Show mode** still never opens a question dialog; ←/→ step keys stay off while one is open.
- **Checked** on own Vite `[::1]` (1440×900, 375×812): Snake-Eye Ash's Yes/No (compact, focus on Yes, Enter answers), the Respond? fan (WANTED + Emergency Teleport: focus on the card, → riffles, Esc keeps it open, phone footer on screen). **Not checked:** SELECT_OPTION with a card, the Extra Deck picker fan, Activate (forced) chains.
