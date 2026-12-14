# Combo simulator — plan (not implemented)

Status: proposal for review, 2026-12-14. Nothing here is built. Mockups: `mockups/` (static HTML, fake data, no engine).
Numbers marked *measured* come from `docs/REPORT.md`; everything else is an estimate or marked *to verify*.

## 0. What it is

The user builds a starting position (hand, own board, opponent hand traps and floodgates), then plays the turn
step by step in **one real OCGCore duel**. Every clickable thing is something the engine offered at that moment.
At each chain window where an opponent hand trap is legal, the engine's own offer becomes a "what if" branch.
The result is a tree of lines (main line + one line per interruption) whose end boards can be compared.

Same rules as the POC: no rule reimplementation, no text parsing, no LLM, no hard-coded expected results.

## 1. Architecture

### 1.1 One persistent duel, driven by the user

Today `analyze()` builds a fresh duel per branch and lets the headless player answer everything
(`src/engine/analyze.ts`). The simulator inverts that: a **session** owns one `Duel` (`src/engine/core.ts`) and stops
at *every* prompt; the UI answers it.

```
UI (main thread)                         Worker
  setup + response log  ── SIM_* ──►   Session { duel, log, head }
  (source of truth)     ◄── state ──    process() until prompt → { prompt, events, board }
```

- **The log in the UI is the source of truth; the live duel is a cache.** A session is `{ setup, seed, responses[] }`.
  The worker can die (timeout, cancel, hang) and the session is rebuilt by replay. This is the same reason
  `host.ts` already kills and restarts the worker: OCGCore cannot be interrupted (REPORT §1).
- `setup` is ordered: insertion order into `duelNewCard` decides sequences and field ids, so the order is part of the
  log, not just the set of cards.
- After every response the worker returns: the next prompt (typed, see §2), the events since the last prompt
  (`MSG_MOVE`, `CHAINING`, `CHAIN_SOLVED`, `CHAIN_NEGATED`, `SUMMONED`, `CONFIRM_CARDS`, …) for the action log,
  and the board from `duelQueryField` / `duelQueryLocation` (exist in `ocgcore-wasm`'s typings).
- `forceConditions` is **off**: the simulator shows real game states only. The probe (`probe.ts`) stays loaded for
  effect labels and operation info, with `NBP_FORCE = false`.

### 1.2 Undo and branching: replay from the log

OCGCore has no snapshot/clone (REPORT §1). Undo, branch switching and crash recovery are therefore **one
mechanism**: build a new duel from `setup`, replay `responses[0..n)`, stop.

- **Prompt check on replay.** Each logged response stores the prompt it answered (type, player, candidate codes +
  locations). On replay, before answering, compare. A mismatch means the scripts, the card DB or the setup changed:
  stop there and show "line diverged at step N" instead of answering blindly. Responses are re-resolved by card
  identity (code + controller + location + sequence), as `analyze.ts` already does for idle actions.
- **Undo** = truncate the log, replay. **Branch** = copy the log prefix, append a different response.
- **One live duel** for the current head only. A finished line keeps its end board as `duelQueryField` JSON, so
  comparing lines needs no live duel.
- Optional: a **warm spare** — a second duel built from `setup` and started, idle, so an undo skips creation.
  Doubles memory (see §6).
- **Snapshots** need an engine patch (REPORT: "clone/snapshot", 1–2 weeks). Not in scope; revisit only if M0
  shows replay is too slow.

### 1.3 The universal deck

Recommendation: **the whole Main Deck catalogue in player 0's Deck, one copy of each, in one duel.**

- *Measured*: Deck behaves linearly; 14,673 cards = 1.19 s creation, ~100 MB wasm heap; nothing in the Deck is
  activatable, so idle checks don't grow with it.
- Hand, field, GY, banishment hold only what the user placed or the combo moved there. The POC's batch limits
  (GY 100, hand 250) exist because the *pool* was dumped into those zones; here they never are. Setup caps: hand ≤ 10,
  GY/banished ≤ 30 each.
- **Extra Deck**: open question (§9). Universal = 2,301 monsters, and every idle prompt evaluates every summon
  procedure against the current field (*measured*: Summon Finder discovery incl. creation 0.26–0.36 s with 2–3
  materials; with 5 monsters + EMZ: *unmeasured*). Alternative: the user's 15.
- **Why not "search on demand"** (deck = user's list, add a card when a search wants it): a deck search's candidate
  list is whatever is physically in the Deck when the prompt fires. Adding a card later means rebuilding the duel
  and replaying, which reshuffles and can change every later prompt. It breaks the persistent-duel model, so it
  is not offered as an equal option; only as a mobile fallback if M0 says the full deck doesn't fit.
- Consequences to show in the UI:
  - one copy each: a line needing a 2nd copy *from the Deck* needs that copy added in setup ("extra copies" field);
  - Deck count is ~14k (cards that count the Deck, deck-out, are unrealistic);
  - draws, excavation, mill, random banish face-down take "whatever is on top" — see §6 determinism.

## 2. Engine prompts that become UI

Every `MSG_SELECT_*` / `ANNOUNCE_*` the player answers (`player.ts` `SELECT_TYPES`) needs a panel. Prompt title
comes from the engine's own `HINT_SELECTMSG` (`HINT_ACTION` map in `analyze.ts`) or the card string
(`texts.json`, `desc = code*16 + n`).

| Prompt | UI | Notes |
|---|---|---|
| `SELECT_IDLECMD` | the play view itself: click a card → its offered actions (activate effect *n*, Normal Summon, Set, Special Summon, reposition). Extra Deck drawer lists `special_summons` from EXTRA. "End turn" = `TO_EP`. | only offered cards are interactive |
| `SELECT_BATTLECMD` | phase bar + attack picker | only if going-second / OTK is in scope (§9) |
| `SELECT_CHAIN` (player 0) | "Respond?" with the offered cards + "Don't chain" | `forced` → no "Don't chain" |
| `SELECT_CHAIN` (player 1) | **not a modal.** Main line auto-passes; offered cards become "what if" badges (§3) | |
| `SELECT_EFFECTYN`, `SELECT_YESNO` | yes/no with the card string | |
| `SELECT_OPTION` | option list (card strings) | |
| `SELECT_CARD`, `SELECT_TRIBUTE` | card picker: min/max counter, grouped by zone, filter combobox; **virtualised** grid (Foolish Burial offers 7,121 *measured*) | |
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

`ANNOUNCE_CARD` carries an opcode filter. **Decision: accept any card from the combobox; on `MSG_RETRY` show
"the engine refused that card" and re-ask.** Evaluating opcodes client-side would be a rule reimplementation.
`player.ts` throws on `MSG_RETRY` today; the session must treat RETRY as "re-prompt", not as a crash.

Auto-answer (with a setting to turn off): prompts with exactly one legal answer, `SELECT_PLACE` when the user
doesn't care (first free zone, `defaultResponse`), `SORT_*` with one item. Auto-answers are still logged.

## 3. Opponent hand traps

- Setup puts the chosen hand traps in **player 1's hand** (and a few dummy cards in their Deck, as today).
- `run()` already answers player 1's `SELECT_CHAIN` with `defaultResponse` = pass (`player.ts`). In the session,
  every player-1 `SELECT_CHAIN` whose `selects` is non-empty is a **chain window**. The main line passes, so the
  windows cost nothing to discover: they are marked on the log step as badges ("Ash Blossom could respond here").
- Clicking a badge creates a branch: log prefix up to that prompt + "player 1 activates X". Then the opponent's own
  prompts (Veiler's target, Imperm's target, Ghost Ogre's target, Droll's nothing) are **answered by the user in the
  opponent's colour**. Then play continues: the user may respond (Called by the Grave if in hand), or adapt the line.
- What the engine decides, not us: which hand trap is legal where (Ash only vs. its categories, Maxx "C" on summon,
  Nibiru after the 5th summon, Droll after a search). Nothing is hard-coded.
- Limits:
  - The UI can show *that* a hand trap is offered at a window, not *why* it isn't elsewhere.
  - A window only exists where OCGCore gives player 1 a `SELECT_CHAIN`. If a real-life priority window has no such
    prompt in the core, it won't appear. *To verify in M3* with Imperm / Nibiru timings.
  - "Explored N of M windows": the tree must always say how many windows were opened as branches; the main line
    alone is not "the combo survives everything".
- Optional later: "auto-explore" — for each window and each offered card, branch and stop at the next player-0
  prompt, to list *which* interruptions are possible. Costs one replay per (window × card); bounded and labelled
  partial.

## 4. Floodgates

- Setup places opponent face-up cards before the turn: monsters (`MZONE`, face-up ATK) and continuous Spells/Traps
  (`SZONE`, face-up), Field Spells (`FZONE`). The engine applies them natively; the UI simply sees fewer offered
  actions.
- *Proven*: Vanity's Fiend (face-up monster lock) removes Special Summon actions (REPORT §4).
- *Untested, M1*: continuous Spells/Traps placed face-up by `duelNewCard` (Skill Drain, There Can Be Only One,
  Dimensional Barrier). A trap placed face-up was never activated; scripts whose lock is registered on activation
  (`EFFECT_TYPE_ACTIVATE` operation, not `initial_effect`) may do nothing. If so, the fix is to **activate** it in a
  pre-turn sequence (opponent's previous turn), which is a larger setup feature.
- Lingering effects that exist only because a card resolved (Dimension Shifter, a declared Dimensional Barrier type)
  cannot be "placed". Open question (§9).
- Floodgates that ask questions on placement (Dimensional Barrier declares a type) get their own prompt during setup.

## 5. Reuse vs new

| Reused as is | Reused, changed | New |
|---|---|---|
| `core.ts` `Duel` (seed param, `add`, `process`, `respond`) | `player.ts` `run()` → a step function that stops at every prompt instead of a strategy loop; RETRY → re-prompt | `src/engine/session.ts`: setup → duel, `step(response)`, `replay(log)`, prompt check |
| `probe.ts` (effect labels, consts for hints/reasons) | `analyze.ts` `actionsOf` / identity re-resolution, `HINT_ACTION` → shared module | board query (`duelQueryField`) → plain JSON |
| `catalogueFor(env, "DECK")` for the universal deck | `host.ts`: session-aware restart (replay log after a worker kill) | protocol `SIM_START`, `SIM_RESPOND`, `SIM_UNDO`, `SIM_GOTO`, `SIM_STATE` (stateful, `sessionId`) |
| `bridge.ts` origin allowlist (no `"*"`) | `protocol.ts` validation for the new actions | event → human log line formatter |
| `texts.json`, card thumbs, explorer combobox and tokens | `defaultResponse` → auto-answer helper | branch tree store, line export/import (JSON) |
| `summons.ts` — not needed in the loop: the idle prompt already lists Extra Deck summons | | UI: setup, mat, prompt panels, chain stack, log, tree, compare |

## 6. Risks and limits

**Performance**
- Creation with full Deck (+ Extra): 1.2 s *measured* for the Deck; with Extra *unmeasured*.
- Per idle prompt cost with a universal Extra Deck and a full board: *unmeasured*. A 40-prompt line replayed on undo
  could take seconds. **M0 measures this before anything else** and decides: universal Extra vs. user's 15,
  warm spare, or the snapshot patch.
- Memory: ~100 MB heap per full-deck duel *measured*; live + spare ≈ 200 MB. Mobile performance never measured
  (REPORT). Mobile may need the user's Deck list instead of the catalogue.
- **Hang risk, M1 test**: a Fusion/Ritual Spell that can use Deck materials (e.g. a "fuse from Deck" spell) with
  14k Deck cards. REPORT: material enumeration *hangs* with 250 hand cards. If it hangs, that card needs a capped
  Deck (archetype + its materials) or the snapshot+instruction-budget patch.
- A hang inside `duelProcess` can only be ended by killing the worker; the step is rolled back (log without it) and
  the card is flagged.

**Determinism**
- Seed fixed per session (`Duel` seed). Same setup + same responses → same duel. Saved lines store the seed and the
  engine/scripts versions (`version.json`); a version change can diverge a line — caught by the prompt check.
- Shuffles, draws, excavation, coin/dice depend on the seed. Options: (a) accept and show the outcome;
  (b) `DUEL_PSEUDO_SHUFFLE` (0x10, "disable decks shuffling") so Deck order = insertion order and a "set the top of
  the Deck" setup field becomes possible. *To verify*: that it keeps insertion order and that searches still work.
  (c) Lua `Duel.MoveSequence(c, SEQ_DECKTOP)` via `loadScript` mid-duel: *to verify*, and it is a hack — last resort.
- Coin/dice: no control without a seed hunt. Show the result; "reroll" = new seed = replay (may change other
  random outcomes in the line). Open question.

**Cards the engine already can't handle**
- 94 newest monsters missing from the pinned BabelCDB (can-summon finding): with one of them the engine returns
  nothing + a script error. Setup search must mark them "not in the engine yet" and refuse them.
- Event-dependent effects work here (real events happen), unlike the analyser's forced pass, but only for events the
  line produces. Opponent's-turn effects and battle need §9 decisions.
- `ocgcore-wasm` enables unsafe Lua libraries (REPORT §5): harmless here, to disable in a custom build.
- Script errors are surfaced per step ("Lua error in c12345.lua") and the step is marked unreliable; never hidden.

## 7. Milestones (each with its acceptance test)

| # | Scope | Acceptance test |
|---|---|---|
| M0 | Spike, no UI: session in Node, full Deck, universal Extra | Script plays a fixed 15-step Snake-Eye line; measure creation, per-step, full replay; heap. Numbers written to `benchmarks/results/sim.md`. Decide Extra Deck scope. |
| M1 | `session.ts` + replay + prompt check + floodgate placement | Node tests: (1) same log twice → identical board JSON; (2) undo 3 steps = fresh replay of the prefix; (3) a tampered log stops with "diverged at step N"; (4) Vanity's Fiend removes the Special Summon actions; (5) Skill Drain and There Can Be Only One placed face-up change offered actions (or the test documents that they don't); (6) the Deck-material Fusion spell finishes within the timeout or is flagged. |
| M2 | Protocol `SIM_*`, worker session, crash recovery | Kill the worker mid-line; the host replays and the UI shows the same board and prompt. Origin checks unchanged. |
| M3 | Hand traps: player-1 windows, branch creation, opponent prompts | With Ash + Maxx "C" in the opponent hand, a search line shows Ash badges on the search steps and Maxx "C" on the summon steps; opening Ash negates the search (`CHAIN_NEGATED`/`DISABLED` event) and play continues. Imperm/Nibiru window behaviour documented. |
| M4 | UI: setup, play view, prompt panels, chain stack, log | Every prompt type in §2 has a panel, exercised by a scripted UI test or a manual checklist in `docs/`; 375 px layout verified. |
| M5 | Branch tree + line comparison + export/import | Two lines compared show the right end-board diff; an exported line re-imports and replays to the same board; a version mismatch shows a warning. |
| M6 | NoBinder embedding (if wanted) | Separate task in the TradeMarket repo, after the legal questions. |

## 8. UI summary (see mockups)

- `mockups/setup.html` — hand search, own board placement, opponent hand traps, floodgates, setup options.
- `mockups/play.html` — field mat, offered actions for the selected card, prompt panel, chain stack, action log.
- `mockups/tree.html` — branch tree and main line vs. "if Ash Blossom here" comparison.
- `mockups/mobile.html` — the play view at 375 px.

Principles: only engine-offered actions are interactive on the play view; free placement exists only in setup;
opponent prompts and interruptions use the opponent colour (`--c-trade`); partial results always say so
("3 of 7 windows explored", "script error at step 9").

## 9. Open questions for the user

1. **Turn scope**: going first only (Main Phase 1 → End) for v1? Or going second with an opponent board and battle?
2. **Extra Deck**: universal (every Extra Deck monster) or the user's 15? Universal is what "any card" implies but
   costs per step (M0 decides the numbers).
3. **Opponent choices**: when Ash/Veiler/Imperm resolve, the user picks the opponent's targets — OK, or a default
   "worst for you" pick?
4. **Randomness**: draws/excavation/coin — fixed seed with "reroll", or a "set the top of the Deck" setup (needs
   PSEUDO_SHUFFLE verification)?
5. **Lingering effects** (Dimension Shifter, opponent's activated traps from their previous turn): needed in v1?
6. **Saving/sharing lines**: local only, export JSON, or stored on NoBinder (account, URL)?
7. **Where it lives**: standalone engine page, or embedded in NoBinder (iframe, like can-summon)? Deck Builder
   "test this hand" entry point?
8. **Hand from a real deck**: start from a NoBinder deck (draw 5 / pick 5) or always hand-picked?
9. **Auto-explore**: should the app branch every hand-trap window automatically (slower, bounded) or only on click?
10. **Copies**: one copy of each card in the universal Deck — acceptable, with an "extra copies" field in setup?
