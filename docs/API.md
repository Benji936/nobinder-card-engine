# TypeScript API

All functions take an `EngineEnv` (wasm core + card DB + script source) as first argument and are synchronous: run
them in a Worker in the browser. Source: `src/api.ts`, `src/engine/*.ts`.

```ts
import { loadEngine, CardDB } from "./engine/core.ts";
const env = await loadEngine(wasmArrayBuffer, new CardDB(cardsJsonRows), (name) => scripts[name] ?? null);
```

| Function | Purpose |
|---|---|
| `analyzeCard(env, cardId, { source, pool, home, maxBranches, timeoutMs, batchSize, forceConditions, picks, onProgress })` | Everything: registered effects, every branch, every selection, moves. |

`picks: [{ action, step, code, zone }]` is the user's choice at one selection step. `action` and `step` come from an `EffectResult`'s `actionKey` and `step`. The card `code` is placed in `zone` (`HAND`, `GRAVE`, `MZONE`, `OPP_MZONE`, …) for every batch and chosen when the engine offers it, so later steps follow that choice. Example: the monster Small World reveals. `EffectResult.chosen` says what was actually picked. If the choice was illegal, the default player's pick appears there instead.

`forceConditions` (default `true`) runs a second pass for effects that were never offered. That pass forces their condition true and fills the board; see REPORT §4 bis.
| `getCardEffects(env, cardId, opts)` | Alias of `analyzeCard`. |
| `getSearchableCards(env, cardId, opts)` | Effects whose selection adds to hand (not costs). |
| `getSummonableCards(env, cardId, opts)` | Effects that Special/Normal Summon. |
| `getMovableCards(env, cardId, opts)` | Effects that move cards (GY, banish, Deck, hand, field, material). |
| `getPossibleSummons(env, materials, { pool, materials, maxResults, timeoutMs })` | Summon Finder over the Extra Deck. |
| `validateInteraction(env, cardId, { home, pool, zones, field?, support?, targetId, action? })` | Custom game state; is `targetId` offered? |
| `buildRelationIndex(env, cardIds, opts)` / `getReverseRelations(index, cardId, { action })` | Reverse lookups from an index of forward runs. |
| `catalogueFor(env, zone)` | The universal pool for a zone. |

Lower level:

| Module | Exports |
|---|---|
| `engine/core.ts` | `Duel` (one headless duel: `add`, `start`, `process`, `respond`, `loadScript`), `CardDB`, `loadEngine` |
| `engine/player.ts` | `run(duel, strategy)` headless player; `defaultResponse(msg)` legal answer for every prompt |
| `engine/analyze.ts` | `analyze(env, scenario, opts)`: actions → replayed branches → interactions/movements/operation info |
| `engine/summons.ts` | `possibleSummons` |
| `engine/probe.ts` | Lua probe loaded via `OCG_LoadScript`: registered effects, operation info, constant names |

## How an analysis runs

1. Build a duel: analysed card in its home zone (HAND first), the candidate pool in one source zone, a few
   effect-less Normal Monsters in the other zones so costs can be paid, an inert opponent.
2. Advance to Main Phase 1. `MSG_SELECT_IDLECMD` lists what the engine allows for the card (activate, summon).
3. For each action, replay a fresh duel, take that action, and let the headless player answer every prompt. Record
   each selection prompt (candidates, min/max, `HINTMSG_*`), the phase (activation vs resolution), `MSG_MOVE` reasons,
   `MSG_BECOME_TARGET`, and `Duel.SetOperationInfo` calls (Lua probe).
4. Every `SELECT_OPTION` / `ANNOUNCE_NUMBER` answer is a branch point: siblings are queued and replayed
   (bounded by `maxBranches` and `timeoutMs`).
5. Large pools are split into batches per zone (`BATCH`) and the candidate lists are merged.

Nothing in this flow knows a card's rules: the scripts and the core decide every candidate.
