# Combo simulator — plan (not implemented)

Status: proposal, revised 2026-12-14 with the user's answers (§9). Nothing here is built. Mockups: `mockups/`
(static HTML, fake data, no engine). Numbers marked *measured* come from `docs/REPORT.md`; *extrapolated* = linear
scaling of a measured number; everything else is an estimate or marked *to verify*.

## 0. What it is

The user builds a starting position (hand, own board, opponent floodgates, cards the opponent activated before the
first action), then plays **their own turn, going first**, step by step in **one real OCGCore duel**. Every clickable
thing is something the engine offered at that moment. The user can fork a line at any step and choose differently;
the result is a tree of their own lines whose end boards can be compared.

The opponent never acts during the turn: no hand traps, no responses (§3 — saved for the going-second version).
The opponent exists only as the owner of face-up floodgates and of effects already applied before the turn (§4).

Same rules as the POC: no rule reimplementation, no text parsing, no LLM, no hard-coded expected results.

## 1. Architecture

### 1.1 One persistent duel, driven by the user

Today `analyze()` builds a fresh duel per branch and lets the headless player answer everything
(`src/engine/analyze.ts`). The simulator inverts that: a **session** owns one `Duel` (`src/engine/core.ts`) and stops
at every player-0 prompt; the UI answers it. Player-1 prompts are answered by `defaultResponse` (pass), except during
the pre-turn sequence (§4.2).

```
UI (main thread)                         Worker
  setup + response log  ── SIM_* ──►   Session { duel, log, head }
  (source of truth)     ◄── state ──    process() until prompt → { prompt, events, board }
```

- **The log in the UI is the source of truth; the live duel is a cache.** A session is `{ setup, seed, responses[] }`.
  The worker can die (timeout, cancel, hang) and the session is rebuilt by replay. Same reason `host.ts` already
  kills and restarts the worker: OCGCore cannot be interrupted (REPORT §1).
- `setup` is ordered: insertion order into `duelNewCard` decides sequences and field ids, so the order is part of the
  log, not just the set of cards.
- After every response the worker returns the next prompt (typed, §2), the events since the last prompt
  (`MSG_MOVE`, `CHAINING`, `CHAIN_SOLVED`, `SUMMONED`, `CONFIRM_CARDS`, …) for the action log, and the board from
  `duelQueryField` / `duelQueryLocation` (present in `ocgcore-wasm`'s typings).
- `forceConditions` is **off**: real game states only. The probe stays loaded for effect labels, `NBP_FORCE = false`.

### 1.2 Undo and branching: replay from the log

OCGCore has no snapshot/clone (REPORT §1). Undo, branch switching and crash recovery are **one mechanism**: build a
new duel from `setup`, replay `responses[0..n)`, stop.

- **Prompt check on replay.** Each logged response stores the prompt it answered (type, player, candidate codes +
  locations). On replay, compare before answering. A mismatch means scripts, card DB or setup changed: stop and show
  "line diverged at step N" instead of answering blindly. Responses are re-resolved by card identity (code +
  controller + location + sequence), as `analyze.ts` does for idle actions.
- **Undo** = truncate the log, replay. **Branch** = copy the log prefix, append a different response ("try
  something else here", available on every step of the log).
- **One live duel** for the current head. A finished line keeps its end board as `duelQueryField` JSON, so comparing
  lines needs no live duel.
- Optional **warm spare**: a second duel built from `setup`, idle, so an undo skips creation. Doubles memory (§6).
- **Snapshots** need an engine patch (REPORT: 1–2 weeks). Revisit only if M0 shows replay is too slow.

### 1.3 Deck sources

Three ways to fill player 0's Deck and Extra Deck. All are built **once, before the duel starts**; nothing is added
mid-duel (that would need a rebuild + replay and reshuffle every later prompt).

| Source | Main Deck | Extra Deck | Hand |
|---|---|---|---|
| **Universal** | every Main Deck card in the engine, ×1 (14,673) or ×3 (44,019) — M0 decides | every Extra Deck monster ×3 (6,903) | hand-picked |
| **Built from your cards** (default proposal) | universal ×1 + ×3 of every card the engine says your starting cards can reach (§1.4) | every Extra Deck monster ×3 | hand-picked |
| **NoBinder deck** | the deck's real 40–60 | the deck's own 15 | draw 5 (seeded) or pick 5 |

Measured and extrapolated cost:
- *Measured*: Deck behaves linearly; 14,673 cards = 1.19 s creation, ~100 MB wasm heap; nothing in the Deck is
  activatable, so idle checks don't grow with it.
- *Extrapolated*: Main ×3 + Extra ×3 ≈ 51k cards ≈ 3.6 s creation and ~300 MB per duel (×2 with a warm spare).
  Desktop maybe; phones unlikely.
- *Unmeasured*: per-idle-prompt cost with 6,903 Extra Deck cards. Every idle prompt evaluates each Extra card's
  summon procedure against the field, and three copies are three evaluations. This is the number M0 must produce.
- Hand, field, GY, banishment hold only what the user placed or the combo moved there; the POC's zone blow-ups
  (GY 100, hand 250) came from dumping the pool there and don't apply. Setup caps: hand ≤ 10, GY/banished ≤ 30 each.
- Universal decks are unrealistic for anything that counts or empties the Deck (deck-out, "if your Deck has N
  cards"); the UI says so on the Deck pile.

### 1.4 "Built from your cards": the derived deck

The user's idea (answer 10): if Sage with Eyes of Blue is in hand, the Deck gets 3 copies of everything Sage
can search or summon. To stay within the POC rules this list comes **from the engine, not from text**:

1. Start set = every card in setup (hand, board, GY, banished).
2. For each card, run the existing analyser (`analyze.ts`, real board, universal pool) and collect every card the
   engine offers **from DECK or EXTRA** in its prompts (search targets, Special Summon from Deck, Fusion/Link
   materials, send-to-GY targets).
3. Add those cards to the set; repeat to a capped depth (proposal: 2).
4. **Generic-enabler cap**: a prompt that offers more than N cards (proposal: 60; Foolish Burial offers 7,121
   *measured*) does not add its candidates ×3 — they stay at ×1 from the universal base. Otherwise one generic card
   pulls in the whole catalogue.
5. Main Deck = universal ×1, plus the derived set raised to ×3. Extra Deck = universal ×3 (answer 2), so the derived
   pass only matters for the Main Deck.

Limits, shown in the UI:
- **Under-inclusion is silent in the engine but not in the UI.** The derived set reflects what the analyser reached
  (its forced-pass and depth limits, REPORT §3). A card it missed is still in the Deck at ×1, so searches still
  offer it; only a 2nd/3rd copy is missing. Setup shows the derived list and its size, lets the user add a card
  ×3 by hand, and offers "switch to universal ×3".
- Cost: one analyser run per starting card per depth level, before the duel. *Unmeasured*; the analyser's per-card
  timing in REPORT is the starting estimate. Cached per card + engine version.

## 2. Engine prompts that become UI

Every player-0 `MSG_SELECT_*` / `ANNOUNCE_*` (`player.ts` `SELECT_TYPES`) needs a panel. Prompt title from the
engine's own `HINT_SELECTMSG` (`HINT_ACTION` map in `analyze.ts`) or the card string (`texts.json`, `desc = code << 20 | n`).

| Prompt | UI | Notes |
|---|---|---|
| `SELECT_IDLECMD` | the play view: click a card → its offered actions (activate effect *n*, Normal Summon, Set, Special Summon, reposition). Extra Deck drawer lists `special_summons` from EXTRA. "End turn" = `TO_EP`. | only offered cards are interactive |
| `SELECT_BATTLECMD` | — | not reached going first (no battle on turn 1) |
| `SELECT_CHAIN` (player 0) | "Respond?" with the offered cards + "Don't chain" | `forced` → no "Don't chain" |
| `SELECT_CHAIN` (player 1) | never shown; auto-pass | going-second version: §3 |
| `SELECT_EFFECTYN`, `SELECT_YESNO` | yes/no with the card string | |
| `SELECT_OPTION` | option list (card strings) | |
| `SELECT_CARD`, `SELECT_TRIBUTE` | card picker: min/max counter, grouped by zone, filter combobox; **virtualised** grid (7,121 offers *measured*) | |
| `SELECT_UNSELECT_CARD` | same picker, one at a time, "Done" when `can_finish` | |
| `SELECT_SUM` | picker with a running level/sum total vs target | `selects_must` pre-checked |
| `SELECT_PLACE`, `SELECT_DISFIELD` | legal zones glow on the mat, click one | |
| `SELECT_POSITION` | ATK / DEF / face-down tiles, only allowed ones | |
| `SELECT_COUNTER` | per-card steppers | |
| `SORT_CHAIN`, `SORT_CARD` | drag/arrow reorder (trigger order, cards to Deck top) | |
| `ANNOUNCE_NUMBER` | number chips (`options`) | |
| `ANNOUNCE_RACE`, `ANNOUNCE_ATTRIB` | chips of `available` | |
| `ANNOUNCE_CARD` | card combobox | decision below |
| `ROCK_PAPER_SCISSORS` | never in a combo; default answer | |

`ANNOUNCE_CARD` carries an opcode filter. **Decision: accept any card from the combobox; on `MSG_RETRY` show "the
engine refused that card" and re-ask.** Evaluating opcodes client-side would be a rule reimplementation. `player.ts`
throws on `MSG_RETRY` today; the session treats RETRY as "re-prompt", not as a crash.

Auto-answer (setting, default on): prompts with exactly one legal answer, `SELECT_PLACE` when the user doesn't care
(first free zone, `defaultResponse`), `SORT_*` with one item. Auto-answers are still logged.

## 3. Opponent responses — going-second version (not v1)

Answers 3 and 9: no hand traps and no opponent interaction in v1. Kept here as the design for later, because the v1
architecture must not block it:

- Player-1 `SELECT_CHAIN` prompts with candidates are **chain windows**. The main line passes, so windows cost
  nothing to discover; each offered card becomes a "what if" branch. The user answers the opponent's prompts
  (Veiler/Imperm targets) in the opponent colour.
- The engine decides which hand trap is legal where (Ash vs. its categories, Maxx "C" on summon, Nibiru after the
  5th summon). Nothing hard-coded.
- Limits to carry over: a window exists only where OCGCore gives player 1 a `SELECT_CHAIN`; the tree must always say
  "N of M windows opened".
- v1 cost of keeping this open: none. The log already records player-1 prompts it auto-passed.

## 4. Floodgates and effects applied before your turn

Player 1 has no hand and never acts during your turn. It owns two kinds of restriction, both in v1.

### 4.1 Face-up floodgates (placed)

- Setup places opponent face-up cards: monsters (`MZONE`, face-up ATK), continuous Spells/Traps (`SZONE`, face-up),
  Field Spells (`FZONE`). The engine applies them natively; the UI simply sees fewer offered actions.
- *Proven*: Vanity's Fiend (face-up monster lock) removes Special Summon actions (REPORT §4).
- *Untested, M1*: continuous Spells/Traps placed face-up by `duelNewCard` (Skill Drain, There Can Be Only One).
  A trap placed face-up was never activated; scripts whose lock is registered on activation may do nothing. If so,
  that card moves to §4.2 (activated, not placed). Setup shows "placement untested" until M1 settles each card.

### 4.2 Activated before your first action (the pre-turn sequence)

Answer 5: lingering effects are in v1 (Dimension Shifter, Dimensional Barrier with its declared type, a floodgate
trap that only works when activated). They can't be placed; they must **happen**. Proposal:

- Setup has a list "Opponent activated before your first action". At session start the session gives player 1
  those cards (hand, or face-down `SZONE` for traps) and, at the first player-1 chain window of turn 1, activates
  them in order. Their prompts (Barrier's type, Shifter's nothing) are answered **by the user in setup**, in the
  opponent colour, and logged like any response. After that, player 1 passes forever.
- Turn order stays as going first (turn 1, no draw). This matches the real case: Shifter and similar are
  activated from the hand during your turn 1.
- *To verify, M1 spike*, not assumed:
  - that player 1 gets a chain window early enough in turn 1 (Draw/Standby/first Main Phase 1 window) for the
    activation to precede the user's first action;
  - that a trap placed face-down by `duelNewCard` before the duel starts can be activated on turn 1 (no
    "set this turn" status) — if not, traps need a different route;
  - fallback if no window exists: start the duel with player 1 as turn player, let it activate, pass to player 0.
    That makes the user's turn turn 2 with a draw from the Deck, i.e. the going-second shape — documented as a
    deviation, not hidden.
- Effects that need a previous opponent turn with events (a monster destroyed last turn, a GY state built by
  the opponent's combo) are out of v1.

## 5. Reuse vs new

| Reused as is | Reused, changed | New |
|---|---|---|
| `core.ts` `Duel` (seed param, `add`, `process`, `respond`) | `player.ts` `run()` → a step function that stops at every player-0 prompt; RETRY → re-prompt | `src/engine/session.ts`: setup → duel, pre-turn sequence, `step(response)`, `replay(log)`, prompt check |
| `probe.ts` (effect labels, hint/reason consts) | `analyze.ts` `actionsOf` / identity re-resolution, `HINT_ACTION` → shared module | `src/engine/derivedDeck.ts`: §1.4 closure, enabler cap, cache |
| `catalogueFor(env, "DECK"/"EXTRA")` for universal pools | `analyze.ts` as the closure's probe (collect DECK/EXTRA offers per card) | board query (`duelQueryField`) → plain JSON |
| `bridge.ts` origin allowlist (no `"*"`) | `host.ts`: session-aware restart (replay log after a worker kill) | protocol `SIM_START`, `SIM_RESPOND`, `SIM_UNDO`, `SIM_GOTO`, `SIM_STATE` (stateful, `sessionId`) |
| `texts.json`, card thumbs, explorer combobox and tokens | `protocol.ts` validation for the new actions; `defaultResponse` → auto-answer helper | event → log line formatter; line store in IndexedDB (answer 6) |
| `summons.ts` — not in the loop (the idle prompt lists Extra summons) | | UI: setup, mat, prompt panels, chain stack, log, tree, compare |

## 6. Risks and limits

**Performance**
- Creation: 1.2 s for Main ×1 *measured*; ~3.6 s for Main ×3 + Extra ×3 *extrapolated*.
- Per idle prompt with Extra ×3 (6,903) and a full board: *unmeasured*. A 40-prompt line replayed on undo could
  take seconds. **M0 measures this first** and decides: Main ×1 or ×3, warm spare, or the snapshot patch.
- Memory: ~100 MB per Main ×1 duel *measured*, ~300 MB for ×3/×3 *extrapolated*; live + spare doubles it. Embedded
  in NoBinder means phones; mobile is never measured (REPORT). Likely: phones get "Built from your cards" at ×1
  Main, or the NoBinder-deck source.
- **Hang risk, M1 test**: a Fusion/Ritual Spell that can use Deck materials with 14k (or 44k) Deck cards. REPORT:
  material enumeration *hangs* with 250 hand cards. If it hangs, that card needs the NoBinder-deck source or the
  snapshot+instruction-budget patch.
- A hang inside `duelProcess` can only be ended by killing the worker; the step is rolled back and the card flagged.

**Determinism and randomness** (answer 4, read as "both")
- Seed fixed per session. Same setup + same responses → same duel. Saved lines store seed and engine/scripts
  versions (`version.json`); a version change can diverge a line — caught by the prompt check.
- **Reroll** = new seed = replay; may change other random outcomes in the line, and the UI says so.
- **Set the top of the Deck**: `DUEL_PSEUDO_SHUFFLE` (0x10, "disable decks shuffling") so Deck order = insertion
  order, and setup can put chosen cards on top for draws/excavation/mill. *To verify in M1*: insertion order is kept,
  searches still work, and a shuffle effect really doesn't shuffle (unrealistic, labelled). Fallback: Lua
  `Duel.MoveSequence(c, SEQ_DECKTOP)` via `loadScript`, last resort.
- Coin/dice: only via reroll.

**Cards the engine can't handle**
- 94 newest monsters missing from the pinned BabelCDB: the setup search marks them "not in the engine yet" and
  refuses them; NoBinder decks containing them say which cards were dropped.
- Event-dependent effects work (real events happen), but only for events the line itself produces.
- `ocgcore-wasm` enables unsafe Lua libraries (REPORT §5): harmless here, to disable in a custom build.
- Script errors are surfaced per step ("Lua error in c12345.lua") and the step is marked unreliable; never hidden.

## 7. Milestones (each with its acceptance test)

| # | Scope | Acceptance test |
|---|---|---|
| M0 | Spike, no UI: session in Node | Script plays a fixed 15-step Snake-Eye line with (a) Main ×1 + Extra ×3 and (b) Main ×3 + Extra ×3; record creation, per-step, full replay, heap in `benchmarks/results/sim.md`. Decide the default Main multiplier and the phone source. |
| M1 | `session.ts` + replay + prompt check + floodgates + pre-turn sequence + PSEUDO_SHUFFLE | Node tests: (1) same log twice → identical board JSON; (2) undo 3 steps = fresh replay of the prefix; (3) a tampered log stops with "diverged at step N"; (4) Vanity's Fiend removes Special Summon actions; (5) Skill Drain and There Can Be Only One placed face-up change offered actions, or the test documents that they don't; (6) Dimension Shifter activated in the pre-turn sequence banishes a card that would go to the GY, before the user's first action; (7) a declared Dimensional Barrier blocks its type; (8) with PSEUDO_SHUFFLE, a card set on top is the one excavated; (9) the Deck-material Fusion spell finishes within the timeout or is flagged. |
| M2 | Derived deck (§1.4) + NoBinder-deck source | Sage with Eyes of Blue as the only starter → derived set contains Blue-Eyes White Dragon ×3 and the LIGHT Tuners Sage searches, derived by the analyser (no lists in code); Foolish Burial alone adds nothing ×3 (cap). A 40-card deck JSON starts a session; "draw 5" is the same 5 for the same seed. |
| M3 | Protocol `SIM_*`, worker session, crash recovery | Kill the worker mid-line; the host replays and the UI shows the same board and prompt. Origin checks unchanged. |
| M4 | UI: setup, play view, prompt panels, chain stack, log | Every prompt type in §2 has a panel, exercised by a scripted UI test or a manual checklist in `docs/`; 375 px layout verified. |
| M5 | Line tree + comparison + local save | Two lines compared show the right end-board diff; lines survive a reload (IndexedDB); a version mismatch on load shows a warning. |
| M6 | Embedded in NoBinder | Separate task in the TradeMarket repo: iframe like can-summon, origin allowlist (no `"*"`), Deck Builder "test this hand" entry point opening the NoBinder-deck source. |

## 8. UI summary (see mockups)

- `mockups/setup.html` — deck source (universal / built from your cards / NoBinder deck), hand search, own board
  placement, opponent floodgates, "activated before your first action", seed / reroll / top of Deck.
- `mockups/play.html` — field mat, offered actions for the selected card, prompt panel, chain stack, action log with
  "try something else here" on every step.
- `mockups/tree.html` — the user's line tree and a two-line comparison.
- `mockups/mobile.html` — the play view at 375 px.

Principles: only engine-offered actions are interactive on the play view; free placement exists only in setup; the
opponent colour (`--c-trade`) marks floodgates and pre-turn effects only; partial results always say so
("derived from 4 cards, depth 2", "script error at step 9").

## 9. Decisions (user, 2026-12-14) and what is still open

| # | Question | Answer |
|---|---|---|
| 1 | Turn scope | Going first only for now. |
| 2 | Extra Deck | Every Extra Deck monster, ×3. |
| 3 | Opponent targets for hand traps | Hand traps and all opponent interaction wait for the going-second version. |
| 4 | Randomness | Yes — read as both: fixed seed with reroll, and "set the top of the Deck" (pending PSEUDO_SHUFFLE check). |
| 5 | Lingering effects in v1 | Yes → §4.2 pre-turn sequence. |
| 6 | Saving lines | Local for now (IndexedDB). |
| 7 | Where it lives | Embedded in NoBinder. |
| 8 | Real deck | Both: universal or a real NoBinder deck. |
| 9 | Auto-explore windows | No opponent in v1. |
| 10 | Copies | ×3 of what the starting cards can search/summon, derived by the engine (§1.4). |

Readings to confirm:
- "No opponent" = no opponent **actions** during the turn; face-up floodgates and pre-turn effects stay (they were
  in the original feature list, and answer 5 keeps lingering effects).
- Answer 4 "Yes" = both options.

Follow-up (2026-12-14): a NoBinder deck uses its own 15 as Extra Deck.

Round 2 (2026-12-14): build in this repo; no phone version; "built from your cards" dropped for now (maybe later from the user's binders);
the Deck follows a pre-selected banlist; both readings confirmed; missing new cards refused until the DB is updated.
POC: `docs/COMBO-SIM-POC.md`. M0 result: every Extra Deck monster ×3 takes minutes per idle prompt, ×1 about 2–3 s.

Still open (before round 2):
1. **Derived deck tuning**: depth 2 and the 60-candidate enabler cap are guesses; M2 shows real sizes. Acceptable as
   defaults with a "switch to universal ×3" escape?
2. **Phones**: if M0 shows ×3/×3 doesn't fit a phone, is "built from your cards at Main ×1" or "NoBinder deck only"
   acceptable on mobile?
