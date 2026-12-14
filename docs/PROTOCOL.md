# JSON protocol (`nobinder-card-engine`, version 1)

Transport: `window.postMessage` between an embedding page and the engine page loaded in an `<iframe>`, and the same
messages between the engine page and its Web Worker. Implemented in `src/protocol.ts` (validation, dispatch),
`src/bridge.ts` (iframe side), `src/host.ts` (worker side). Any implementation speaking these messages can replace
the engine.

## Envelope

Every message carries `protocol: "nobinder-card-engine"` and `version: 1`.

### Request (embedder → engine)

```json
{ "protocol": "nobinder-card-engine", "version": 1, "type": "request",
  "requestId": "request-001", "action": "GET_SEARCHABLE_CARDS",
  "payload": { "cardId": 32807846, "source": "DECK" } }
```

- `requestId`: 1–64 chars of `[A-Za-z0-9_.:-]`, chosen by the caller, echoed in every reply.
- Invalid messages get an `error` response with code `BAD_REQUEST`; they never reach the engine.

### Response (engine → embedder)

```json
{ "protocol": "nobinder-card-engine", "version": 1, "type": "response", "requestId": "request-001",
  "status": "success",
  "data": { "cardId": 32807846, "effects": [ { "effectIndex": 0, "action": "ADD_TO_HAND", "...": "..." } ] },
  "metadata": { "engineVersion": "ocgcore-wasm@70003ac ygopro-core@1e3bcfd",
                "scriptsVersion": "CardScripts@35c181d BabelCDB@59c0a67",
                "executionTimeMs": 2440, "complete": true, "cached": false } }
```

`status`: `success` | `error` | `cancelled` | `timeout`. On non-success, `error: { code, message }` with code
`BAD_REQUEST`, `ENGINE_ERROR`, `TIMEOUT`, `CANCELLED` or `WORKER_CRASH`.

`metadata.complete` is `false` whenever any part of the answer is partial (custom pool, branch limit, timeout,
unreachable effect). **A result with `complete: false` must never be shown as exhaustive.**

### Progress (engine → embedder)

```json
{ "protocol": "nobinder-card-engine", "version": 1, "type": "progress", "requestId": "request-001",
  "stage": "GRAVE", "done": 3000, "total": 14234 }
```

### Ready (engine → embedder, once)

Sent only when the iframe URL has `?parentOrigin=<origin>` and that origin is allowlisted:
`{ "protocol": "nobinder-card-engine", "version": 1, "type": "ready" }`.

## Actions

| Action | Payload | `data` |
|---|---|---|
| `HANDSHAKE` | `{}` | protocol version, action list, card count, data versions, load timings |
| `SEARCH_CARDS` | `{ query }` (≤100 chars) | `[{ id, name, type, level }]`, max 50 |
| `GET_CARD_EFFECTS` / `ANALYZE_CARD` | `{ cardId, source?, pool?, maxBranches?, timeoutMs?, noCache? }` | `QueryResult` |
| `GET_SEARCHABLE_CARDS` | same | `QueryResult`, effects filtered to `ADD_TO_HAND` |
| `GET_SUMMONABLE_CARDS` | same | `QueryResult`, effects filtered to `SPECIAL_SUMMON` / `NORMAL_SUMMON` |
| `GET_MOVABLE_CARDS` | same | `QueryResult`, effects filtered to card movements |
| `GET_POSSIBLE_SUMMONS` | `{ materials: id[1..5], withMaterials?, maxResults? }` | `{ results: [{ code, method, materialPrompts?, materialsUsed?, summoned? }], poolSize, complete, … }` |
| `GET_REVERSE_RELATIONS` | `{ cardId, action? }` | `{ relations: [{ from, action, role, zone }], coverage }` |
| `VALIDATE_INTERACTION` | `{ cardId, targetId, action?, gameState: { home, pool, zones, field?, support?, opponentField? } }` | `{ valid, validation, interactions }` |
| `CANCEL` | `{ requestId }` | `null`; the cancelled request answers `status: "cancelled"` |

`source`: `DECK` | `HAND` | `GRAVE` | `REMOVED` | `EXTRA` | `ALL` (default `ALL`). `pool` (≤ 20 000 ids) replaces the
universal pool; results are then marked incomplete.

### `QueryResult.effects[]`

| Field | Meaning |
|---|---|
| `effectIndex` | index into `registeredEffects` (what `initial_effect` registered), `null` if it cannot be tied |
| `branch` | one replayed path: an action plus a sequence of option/number answers (`options`) |
| `trigger` | `ACTIVATE@HAND`, `NORMAL_SUMMON@HAND`, … |
| `role` | `COST` (chosen card moved with `REASON_COST`), `TARGET` (`MSG_BECOME_TARGET` followed), `EFFECT` (selection during resolution), `PROCEDURE`, `SELECTION` |
| `action` | from the engine's own selection hint (`HINTMSG_*`), else the script's `SetOperationInfo` category |
| `source` / `destination` | zones of the offered candidates / zone implied by the hint |
| `quantity` | `min`/`max` of the selection prompt |
| `matchingCardIds` | every candidate the engine offered from the requested source zone, across all batches |
| `resolved` | the cards one concrete replay actually moved (first batch only) |
| `validation` | see below |
| `limitations` | count limits, batching caveats, operation-info zones |

### `validation`

| Value | Meaning in this POC |
|---|---|
| `SCENARIO_VALIDATED` | candidates offered by the engine in a concrete, fully-run game state, over the full catalogue for that zone |
| `INCOMPLETE` | some candidates or branches were not explored (custom pool, timeout, branch limit) |
| `CONDITIONAL` | a registered activatable effect the engine never offered in the generated states (unmet condition) |
| `UNSUPPORTED` | continuous / procedure effects: listed, not explored as actions |
| `FILTER_MATCHED` | reserved. Calling a script's filter outside a game flow is not implemented (see report) |

## Security rules

- The engine accepts messages only when `event.source === window.parent` and `event.origin` is in
  `ALLOWED_ORIGINS` (`VITE_ALLOWED_ORIGINS` at build; dev default `http://localhost:5174`).
- Replies are sent to `event.origin`, never `"*"`.
- Payloads are validated before dispatch (`validateRequest`).
- Embedders should check `event.origin === engineOrigin` and `event.source === iframe.contentWindow`.
