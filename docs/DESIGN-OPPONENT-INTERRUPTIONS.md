# Design: opponent interruptions (hand traps) in the combo simulator

Status: P1 (the map) built 2026-12-21: `opponent.hand`, `Step.windows`, `src/sim/interrupts.ts`, tests in `tests/interrupts.test.ts` (both §2.1 assumptions verified there). P2+ not started.
Scope: going first, turn 1, as today. The opponent gets real cards that it may activate during your combo
(Ash Blossom, Effect Veiler, Infinite Impermanence, Nibiru, Droll & Lock Bird, Ghost Belle, Maxx "C"/Mulcharmy,
board breakers on your End Phase are discussed but are a later phase).

Legend used below: **[checked]** = read in the code at commit 301f3c2; **[measured]** = a number already written in
`docs/COMBO-SIM-POC.md`; **[assumption]** = not verified, needs a spike before building on it.

---

## 0. What exists today (the facts the design builds on)

- **[checked]** `SimSession` (`src/engine/session.ts`) runs one duel and stops at each prompt the user must answer.
  `log: LogEntry[]` is the source of truth; `replay()` re-answers it and stops (`diverged`) at the first prompt whose
  `promptSignature` (kind | player | offered cards | idle list sizes) differs from the recorded `sig`.
- **[checked]** Player 1 never shows up in the log on its own. In `advance()` every player-1 prompt goes to
  `opponentAnswer()`, which returns `defaultResponse()` (pass a non-forced `SELECT_CHAIN`, yes / first option otherwise)
  and is answered **inside** `advance()`, unlogged. Player-0 `SELECT_CHAIN` with nothing to chain is also passed unlogged.
- **[checked]** There is already a precedent for an opponent that acts: `setup.opponent.activate`. Those cards are put
  in player 1's hand (Traps: set face-down), activated at player 1's first chain window that offers them
  (`pendingActivate`), and while they are on the chain their player-1 prompts are **shown to the user**
  (`Prompt.opponent = true`, UI line "Your opponent's choice (you answer for them)"). Those answers *are* logged, with
  a player-1 `sig`.
- **[checked]** Player 1 holds: `opponent.field` (floodgates), `opponent.activate`, the `lateWatchers` copies under its
  Deck / in its Extra Deck, and 5 vanilla Blue-Eyes in the Deck.
- **[checked]** `History` (`src/engine/history.ts`) moves the duel to any answer of the trunk by restoring wasm memory
  (full copy + XOR deltas, ~40 ms restore for 150 MB, points every 4th answer on a cold build, every answer after).
  `goTo()` in `sim.worker.ts` seeks to the longest common prefix and replays the rest.
- **[checked]** `remap()` (`src/engine/remap.ts`) re-plays later answers "by the card they chose" after the log changed;
  the worker op `remap` uses it when a step is removed. This is exactly the tool needed to ask "does the rest of my
  combo still work after this interruption?".
- **[checked]** A second worker instance (the fx worker) keeps its own duel and History for background checks
  (Extra Deck effects, summons). An interruption scan can be a third op on it.
- **[checked]** Saved combos: standalone `Combo { id, name, setup, log, updated }` in localStorage `nbsim.v2`;
  embedded, the NoBinder contract (`side-session-notes/.../sim-embed-contract.md`) stores
  `{ engine, name, setup, log, hand, steps, board, gy, banished, versus }`, setup and log opaque to NoBinder.
- **[checked]** `docs/COMBO-SIM-PLAN.md §3` already sketched this: player-1 `SELECT_CHAIN` with candidates = chain
  windows, the engine decides legality, "N of M windows opened". This design is that section, made concrete.
- **[measured]** Answer cost: ~170 ms (refill Deck) to ~520 ms (×3 Deck) per answer; ~0.2–0.8 s per idle prompt with a
  small Extra Deck; ~1.8–3.3 s per idle with every Extra monster. A cold replay of a 37-answer combo ~15 s; History seek
  ~150 ms plus the answers after the nearest point.

---

## 1. User-facing modes

Ordered from most to least useful per unit of work.

### 1.1 "Where can I be interrupted?" (the map) — read-only, cheapest, most informative

The user picks one or more hand traps (or a preset, 1.3). The sim replays the clean combo once and lists, for every
step, which of those cards the engine **would have let the opponent activate** there:

```
Step 3  Normal Summon Fire King Avatar Arvata   → Ash? no · Veiler ✓ · Imperm ✓ · Droll? no
Step 4  Arvata: add 1 "Fire King" card           → Ash ✓ (search) · Veiler ✓ · Imperm ✓ · Droll ✓ (after the add)
Step 9  Special Summon #5 (Nibiru threshold)    → Nibiru ✓
...
Your combo has 23 steps; with Ash + Veiler + Imperm + Nibiru the opponent has 31 windows on 14 of them.
```

No branch is created; nothing is saved unless the user asks. This answers the question players actually ask ("where
does Ash hit this line?") and costs one replay.

### 1.2 Interrupt here (manual branch) — the core interactive mode

From the map (or from the step strip), the user clicks "Ash here" on a window. The sim goes to that point, the opponent
chains the card, the user answers the opponent's choices in the opponent colour (Veiler/Imperm target, Ash's target is
automatic), then the user **plays through it**: chain a response (Called by the Grave, Crossout) or not, and continue the
combo by hand. The result is a **branch** of the combo: "vs Ash on step 4". Several branches per combo, each a full
line of its own.

### 1.3 Presets ("Test against…")

One click to put a package in the opponent's hand:
- TCG 2026.10 common: Ash Blossom, Maxx "C"/Mulcharmy (if legal), Effect Veiler, Infinite Impermanence, Nibiru,
  Droll & Lock Bird, Ghost Ogre, Ghost Belle.
- OCG equivalent, filtered by `ot` and the chosen banlist (the sim already does `allowed()` + region filters).
- "Custom": the user's own list (searched like any card; the card search already filters by kind).
The presets are data (a JSON file built with the banlist), not code. **[assumption]** the exact package per format is
the owner's call; the doc does not fix it.

### 1.4 "Best point" (auto) — the opponent picks where it hurts most

For each hand trap in the package, the sim tries every window from the map, lets the opponent interrupt there, then
replays the rest of the clean combo **by card** (`remap`) and measures how far it still goes. Output, ranked:

```
Ash Blossom
  Step 4 (Arvata search)       combo stops at step 5 of 23   ← worst for you
  Step 11 (Sanctuary search)   combo stops at step 12
  Step 2 (Pot draw)            combo keeps going: 23/23 (a different card was searched? no: Ash missed nothing)
Effect Veiler
  Step 6 (on Garunix)          combo stops at step 7
```

"Stops at" is honest but crude: remapped answers can't take a detour, so a line that a human would reroute around
the interruption still shows as "stops". It ranks choke points; it does not prove the combo dies. The user opens any
row as a manual branch (1.2) and plays the detour.

### 1.5 Not proposed (or later)

- **An opponent that decides on its own during free play** ("play against a hand-trap AI"). Needs a policy for every
  window, makes every edit of the combo re-decide, and fights the replay model (a different decision after any upstream
  change). The scripted, user-placed interruption (1.2) gives the same learning with deterministic replay. Revisit only
  if 1.4's ranking is good enough to be the policy ("opponent uses its best point").
- **Full search of the user's best response line** (minimax over both players): exponential, out of scope.
- **Board breakers on your End Phase / their turn** (Lightning Storm, Evenly, Dark Ruler No More, Kaiju): the sim ends
  at the opponent's turn (`NEW_TURN` → `ended`), and these are used on the opponent's own turn, so they need turn 2.
  Later phase, see §5. (Quick effects the opponent may use during *your* End Phase are in scope like any hand trap.)

---

## 2. How it works in OCGCore

### 2.1 Giving the opponent real cards

- `SimSetup.opponent` gets a new list, `hand: number[]` ("cards the opponent holds and may use"), distinct from
  `activate` ("activated before your first action"). `build()` adds them with `d.add(c, LOC.HAND, 1)` exactly like
  today's Monsters/Spells of `activate`. Set Traps/Quick-Play Spells for "opponent field, face-down" use the existing
  SZONE path (`opponent.field` with `position: "SET"`) — **[assumption]** a Trap placed face-down before the duel can be
  activated on turn 1: COMBO-SIM-PLAN §4.2 lists this as an M1 spike; check whether it was settled before relying on it
  (Imperm is a Trap that works from the hand when you control nothing, so the hand route covers the main case).
- Player 1 has no Main Deck except vanilla Blue-Eyes and watchers, and draws nothing on turn 1, so Maxx "C"-style
  draws for player 1 draw a vanilla. Good enough: the draw itself is the punishment being simulated; mention it in the
  UI ("the opponent's draws are blanks").
- **[assumption, important]** Adding cards to player 1's **hand** does not change the duel's random stream, so the
  clean combo's Deck order / draws / shuffles stay identical. Reason: the hand is not shuffled, and player 1's Deck size
  is unchanged. Adding to player 1's **Deck** would change the shuffle. Verify with a test: same seed, with and without
  4 hand traps, compare the `DRAW`/`SHUFFLE_DECK` events of a combo that searches and shuffles.
- Cards whose conditions read the opponent's hand size ("if your opponent has N cards in hand") will now behave
  differently. That is correct game behaviour, but it means the clean combo itself can change when a package is added:
  the replay's sig check catches it (diverged), the UI says so.

### 2.2 Chain windows for the opponent

- **[checked]** The engine already offers player 1 a `SELECT_CHAIN` at every window and `advance()` already sees it. With
  a hand trap in hand, `prompt.selects` lists it whenever it is legal there. The engine decides legality: Ash only on
  its categories, Nibiru only after the 5th summon in the same chain-closed state, Droll only after an add, Veiler only
  on a face-up monster's effect, Imperm only on a face-up monster. **Nothing card-specific is coded.**
- Window identity: a window is the pair *(answer index k, ordinal n)* = "after your k-th logged answer, the n-th
  player-1 `SELECT_CHAIN` inside that `advance()` that offered cards". It is stable across replays of the same prefix
  because the engine is deterministic for a given setup + answers (that is what the sig check already relies on).
- **[checked]** Recording windows is free: add a `windows` list to `Step` filled in `advance()` when a player-1
  `SELECT_CHAIN` has `selects.length > 0` (ordinal, offered codes, chain state, the event that opened it). No extra
  engine work — the map (1.1) is a by-product of normal play/replay once the package is in the hand.

### 2.3 Making the opponent interrupt

A new optional field on `LogEntry`, riding on the answer before the window (like `adds`/`extra` do):

```ts
interface Interrupt { n: number; code: number; desc?: number }   // n-th offered player-1 window, chain this card (effect desc if several)
interface LogEntry { answer; sig; adds?; extra?; opp?: Interrupt[] }
```

`advance()` keeps a counter of player-1 windows since the last answer; when `(n, code)` matches an entry of the current
`opp`, it answers `SELECT_CHAIN` with that card's index instead of passing. A missing card at that window (the line
upstream changed) → treat like a diverge: stop, say "Ash was planned at step 4 but the engine doesn't offer it there
anymore".

Why a rider and not a logged player-1 prompt: the clean log stays byte-identical (no extra "opponent passed" entries
between your answers), so every existing combo replays unchanged, and a branch = clean prefix + one rider + its own
continuation. `History.common()` sees the shared prefix and seeks straight to it.

### 2.4 Who answers the opponent's prompts

After the opponent chains its card, it may get prompts: targets (Veiler, Imperm), costs (discard itself — automatic),
choices (Ghost Belle target in GY, Droll none, Nibiru's tributes + token position). Three answerers:

1. **The user, in the opponent colour** — generalise today's `preTurn` rule in `opponentAnswer()`: while any card the
   opponent chained *because of an interrupt* is on the chain or resolving, non-chain player-1 prompts go to the user
   (`Prompt.opponent = true`) and are logged like today's pre-turn answers. Default for manual branches.
2. **Simple rules** (for the scan, 1.4): Veiler/Imperm target = the monster whose effect is the chain link just below
   (the engine usually offers exactly that when it's a negate-on-activation); otherwise `defaultResponse` (first
   offered). Good enough to rank windows, not for a saved line — the user re-answers when opening the branch.
3. **Search** over the opponent's choices: not proposed. The choices are few (1–5 targets); the scan can try each target
   for Imperm/Veiler as separate rows if it matters ("Imperm on Garunix" vs "Imperm on Arvata").

Your own response to the interruption (Called by the Grave on Ash, Crossout, Ash on Nibiru…) is an ordinary player-0
`SELECT_CHAIN` with candidates, logged and shown like any other step. Today the user would need those cards in hand;
in Show/Map mode a hint "You could respond with: Called by the Grave (in your Deck)" is a cheap extra (later).

### 2.5 Finding the "best point" (1.4) and its cost

Per (hand trap, window):
1. `History.seek` to answer k (in the fx worker's duel, so the user's duel is untouched).
2. Answer log[k] with `opp: [{ n, code }]`; opponent prompts by simple rules (2.4.2); your own new chain window with
   your candidates: pass (the clean line had none there).
3. Replay log[k+1..] through `remap` (by card) until one doesn't fit; score = answers kept, and the end board size if it
   reaches the end.

Cost estimate **[assumption, from measured per-answer times]**:
- Map: 0 extra (by-product of the replay the sim does anyway) once the package is in hand.
- Scan: W windows × (seek ~0.15 s + R remaining answers × 0.2–0.5 s). A 40-answer combo with 30 windows, on average
  20 answers after each window: 30 × (0.15 + 20 × 0.3) ≈ **3 min** with the refill Deck; ~6 min with ×3. Too slow to
  run on every edit; fine as an explicit "Find the worst point" button with progress (partial results stream like the
  fx check already does).
- Cheap cuts: (a) score only "does the next idle prompt still offer the card the clean line used" (R = 1–3 answers):
  ~30 × 0.8 s ≈ **25 s**, ranks most choke points; (b) dedupe windows whose interrupted state is the same (Ash at two
  windows of the same chain link); (c) stop a branch as soon as it is worse than the best one found (it can only go
  down). Recommend (a) as default and full depth as "Deep scan".
- History memory: the scan seeks the trunk only; the branch answers are played, not recorded (the `seek` pattern).
  Heap restore between branches (~40 ms) is negligible.

---

## 3. Data model

### 3.1 Setup

```ts
opponent: {
  field: Placed[];          // unchanged
  activate: number[];       // unchanged: used before your first action
  hand?: number[];          // NEW: may be used during your combo (only when an interrupt / scan asks)
}
```

`hand` absent = today's behaviour. A non-empty `hand` with no `opp` riders anywhere = the opponent holds the cards and
never uses them: the clean combo plus a map.

### 3.2 Branches

A combo stays one object; branches live next to the clean log:

```ts
interface Combo {
  id; name; setup; log /* clean line, unchanged */; updated;
  branches?: Branch[];
}
interface Branch {
  id: string;
  name: string;              // "vs Ash on step 4" (auto), editable
  at: number;                // k: the clean answers it shares (log.slice(0, k))
  log: LogEntry[];           // its own answers from k on; log[0] carries the opp rider
  hand?: number[];           // the opponent package this branch was made with, if it differs from setup.opponent.hand
  verdict?: "through" | "stopped" | null;   // user-set or from the end board: "played through it" / "combo stopped"
}
```

Full branch log = `combo.log.slice(0, at)` + `branch.log`. Replay, sig check, History seek, Show mode all work on that
concatenation unchanged. **[checked]** The worker's `goTo` already seeks the common prefix, so switching between the
clean line and a branch replays only the branch part.

Edge: editing the clean line *before* a branch's `at` invalidates the branch's assumptions. Keep the branch; on open,
replay it; if it diverges, show it as "out of date since you changed step N" with Remove / Re-place (re-place = find the
same (code) window nearest to the old step on the new line, then `remap` the branch's answers).

### 3.3 Existing saved combos and the sig check

- No `branches`, no `opponent.hand`, no `opp` riders → replay is identical. **[checked]** nothing in the sig or replay
  path reads fields it doesn't know.
- Adding a package to an old combo rebuilds it with cards in player 1's hand: the clean line *should* replay unchanged
  (2.1 assumption); if a card reads hand sizes it diverges and the existing "Your steps stop at step N" message shows.
- `promptSignature` is unchanged. The opponent's prompts during an interruption get player-1 sigs like today's pre-turn
  prompts. The rider is not part of the sig (it is an answer detail, like `adds`).

### 3.4 Embed contract (NoBinder)

Additive, still `v: 1`:
- `combo.branches` rides inside the opaque combo (NoBinder stores `data` as-is). Summary fields stay about the clean
  line, so `ComboMiniField` and current tiles are unchanged.
- New optional summary for tiles: `interruptions: [{ name, card, step, verdict, board? }]` — one per branch, `card` =
  the hand trap, `verdict` for a badge. NoBinder can ignore it until it wants it.
- `sim:open` may carry `focus: { branch: id }` to open Show mode on a branch. Absent = clean line.
- Write the change into `sim-embed-contract.md` and tell the NoBinder session, per the contract's rule.

Tile sketch (NoBinder, later):
```
┌ Fire King – 1 card ─────────────────┐
│ [mini field: end board]             │
│ 23 steps · 5 cards on board         │
│ vs Ash ✓  vs Veiler ✓  vs Nibiru ✗  │  ← chips: played through / stopped; click opens Show on that branch
└─────────────────────────────────────┘
```

---

## 4. UX sketch

### 4.1 Turning it on, picking interrupters

The opponent bar already lists floodgates and "activated before". Add a third group:

```
Opponent ─────────────────────────────────────────────────────────────────
 Floodgates: —        Before your turn: —
 In hand (may interrupt): [Ash] [Veiler] [Imperm] [Nibiru]  [+ card]  [Preset ▾]   ( ) Show windows
```

"Show windows" toggles the map overlay. Adding/removing a card there is a setup change: the existing
`changeSetup(…, "Adding … and replaying your steps…")` path, unchanged.

### 4.2 The map on the step strip

Each step gets small hand-trap pips where the opponent could have chained:

```
 Start │ 1 Pot of Prosperity │ 2 NS Arvata ·V·I │ 3 Arvata search ·A·V·I·D │ 4 …  │ 9 SS #5 ·N │
```

Hover/tap a pip: "Ash Blossom could negate Arvata's search here. [Interrupt here] [Show all windows]".
A panel lists every window (the 1.1 table) with a header "31 windows on 14 of 23 steps".

### 4.3 Interrupting and playing through

Click "Interrupt here" → the sim seeks to the step, the opponent's card flies from their hand (opponent colour), the
chain shows `1 Arvata ← 2 Ash Blossom`, then:

```
┌ Opponent: Ash Blossom & Joyous Spring ────────────────────────────────┐
│ They chain Ash to Arvata's search.                                     │
│ Your response?   [Called by the Grave]  [No response]                  │  ← your normal chain prompt
└────────────────────────────────────────────────────────────────────────┘
```

For Veiler/Imperm the dock first shows "Your opponent's choice (you answer for them): choose the monster to negate"
(today's opponent-colour prompt). Then the user continues as usual; every answer goes into the branch.

A branch bar replaces the step-strip title while on a branch:

```
 ◀ Clean line │ Branch: vs Ash on step 3 (12 steps) │ Played through? [Yes] [No] │ Rename │ Delete
```

### 4.4 Best point

Button "Find the worst interruption" in the map panel → progress ("Ash: 6 of 11 windows…"), streamed rows as in 1.4,
each with [Open as branch]. Text under it: "Ranks where your combo stops if you keep playing the same cards. A detour
may still exist: open the branch to look for one."

### 4.5 Show mode

Show plays the clean line. If the combo has branches, the Show bar gets a selector `Line: Clean ▾ / vs Ash (step 3) /
vs Veiler (step 6)`. On a branch, Show plays the shared prefix fast (or jumps: `showGo` to `at`) and then the branch at
normal speed, with the interruption step highlighted in the opponent colour.

---

## 5. Risks and limits

- **Window coverage** — an opponent can only act where OCGCore gives player 1 a `SELECT_CHAIN`. That is the real
  game rule (no window = no activation), so it's correct by construction, but the UI must not imply "Ash can't hit
  this line" when the reason is "Ash wasn't in the package". Always name the package in the map header.
- **Trigger timing / "missing the timing"**, SEGOC ordering, Nibiru's "after the 5th summon … when the chain resolves"
  — all the engine's; nothing coded. Risk is only in the UI labelling the window ("after which event?"): use the last
  event of that `advance()` slice.
- **Opponent prompts the UI never showed** — today only pre-turn cards ask player 1 anything; Nibiru's token position,
  Ghost Belle's GY target, Imperm's column effects, `ANNOUNCE_*` for some board breakers have not been exercised in
  opponent colour. **[assumption]** the generic prompt UI handles them since it renders by `kind`, but the board
  targeting code (`targets` map in main.ts) may only look at player 0's side for some kinds. Spike each preset card.
- **Determinism** — replay relies on the engine being deterministic per setup + answers. Riders keep that. The one
  risk is 2.1 (opponent hand affecting RNG); test before building.
- **Performance** — map: free. Manual branch: same as any step + one seek. Scan: minutes at full depth (2.5); default
  to shallow scoring. Opponent hand cards add per-window chain checks for player 1 — **[assumption]** small (a handful
  of cards × a cheap condition), measure once: replay a 40-answer combo with and without the preset.
- **History budget** — branches are separate lines; switching lines drops History points of the old trunk past the
  shared prefix (`answered()` truncates). Switching back costs a replay of the branch part only. Acceptable.
- **Turn boundary** — everything after your End Phase is out (sim ends at `NEW_TURN`). End-Phase-of-your-turn
  activations (opponent quick effects in your EP) *are* in.
- **Scan is a heuristic** — "stops at step N with the same cards" ≠ "this hand trap beats the combo". Say so in the UI.
- **Legal scope unchanged** — same engine, same scripts, same AGPL boundary (NoBinder only stores opaque JSON and an
  optional summary). No new third-party data; presets are card ids + the banlist data already shipped. No change to
  `docs/LEGAL-ENGINE-INTEGRATION.md`.

---

## 6. Phased plan (smallest useful first)

| Phase | What | Effort | Value |
|---|---|---|---|
| **P1 Map** | `opponent.hand` in setup + build; `Step.windows` recorded in `advance()`; opponent-hand row in the opponent bar; pips on the step strip + windows panel. No interruptions yet. Tests: clean combo replays identically with a 4-card package (RNG assumption); windows listed for Ash on a search, Nibiru on 5th summon, Veiler on a NS monster effect. | ~2–3 days | Answers "where can Ash hit me" for every saved combo, zero risk to existing combos. |
| P2 Manual branch | `opp` rider in `LogEntry` + `advance()` matching; opponent-colour prompts while an interrupter is on the chain (generalise `preTurn`); `Combo.branches` (standalone storage); branch bar; Show line selector. | ~4–6 days | Play through an interruption and save it next to the clean line. |
| P3 Presets | Package JSON per format/banlist built with the banlist data; Preset menu. | ~1 day | One-click setup. |
| P4 Best point | fx-worker op `scan` (seek, rider, simple opponent rules, shallow remap score, streaming); "Deep scan" option. | ~3–4 days + tuning | Ranks choke points automatically. |
| P5 NoBinder | Contract addition (`branches` opaque, `interruptions` summary, `focus`), tile chips, open-on-branch. Coordinate with the NoBinder session. | ~2 days each side | Shows resilience on deck pages. |
| Later | Opponent face-down set cards (needs the §4.2 set-trap spike), response hints from your Deck, going second / turn 2 board breakers. | — | — |

**Recommended first phase: P1 (the map).** It needs no change to the log format, keeps every saved combo bit-for-bit,
costs no engine time beyond the replay that already happens, and settles the two assumptions everything else depends on
(opponent hand doesn't disturb RNG; the engine offers the expected windows for the preset cards). P2 builds directly on
the window identities P1 records.
