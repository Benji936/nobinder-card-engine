# nobinder-card-engine (POC)

Queries Yu-Gi-Oh! card interactions by **running the real Project Ignis rules**: OCGCore (EDOPro's core) compiled to
WebAssembly, the official Lua CardScripts, and a headless player that records what the engine offers at every
selection. No rule is reimplemented, no text is parsed, no LLM is involved.

Runs entirely in the browser (Web Worker), independent of NoBinder. NoBinder (or any app) talks to it through a
documented JSON `postMessage` protocol from a cross-origin iframe.

> Status: proof of concept. Not published, not deployed. Licence: AGPL-3.0-or-later (see `LICENSE`,
> `THIRD_PARTY_NOTICES`, `docs/LEGAL-QUESTIONS.md`).

## Quick start

Requirements: Node ≥ 22.6 (TypeScript is run with `--experimental-strip-types`), Python 3, git.

```sh
npm install
# vendored sources (git-ignored), pinned to the commits in THIRD_PARTY_NOTICES
git clone https://github.com/ProjectIgnis/CardScripts vendor/CardScripts
git clone https://github.com/ProjectIgnis/BabelCDB vendor/BabelCDB
git clone https://github.com/n1xx1/ocgcore-wasm vendor/ocgcore-wasm
npm run data          # builds public/data/{cards,scripts,version}.json
npm test              # 16 end-to-end tests against the real engine (~6 s)
npm run dev           # card explorer on http://localhost:5173 (developer tools: /tools.html)
npm run dev:external  # "external app" demo on http://localhost:5174 (embeds the engine in an iframe)
```

Optional: `npm run index` builds `public/data/relations.json` for reverse lookups; `npm run bench` and
`node --experimental-strip-types benchmarks/queries.ts` reproduce the measurements in `benchmarks/results/`.

## Layout

```
src/engine/   core.ts (wasm + duel), player.ts (headless player), analyze.ts (branch explorer),
              summons.ts (Summon Finder), probe.ts (Lua instrumentation via OCG_LoadScript)
src/api.ts    high-level API (getSearchableCards, getPossibleSummons, …)
src/protocol.ts  JSON protocol: validation + dispatch
src/worker/   Web Worker entry (data loading, Cache API, IndexedDB result cache)
src/host.ts   main-thread worker owner: queue, timeout, cancel (terminate + restart)
src/bridge.ts iframe bridge with origin allowlist
src/demo/     explorer.ts (search + effect-by-effect view), main.ts (developer tools, 7 tabs)
demo-external/  a second-origin page that embeds the engine
tests/  benchmarks/  scripts/  docs/
```

## Docs

- `docs/REPORT.md` — feasibility report (French): answers, measurements, limits, effort estimate.
- `docs/INTEGRATION.md` — proposed NoBinder integration.
- `docs/PROTOCOL.md` — JSON protocol. `docs/API.md` — TypeScript API.
- `docs/BUILD-WASM.md` — rebuilding the wasm and data from pinned sources.
- `docs/LEGAL-QUESTIONS.md` — licensing questions to validate.
