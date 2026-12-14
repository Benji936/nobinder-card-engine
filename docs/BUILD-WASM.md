# Rebuilding the WebAssembly engine from source

The POC uses the prebuilt `ocgcore.sync.wasm` from npm `ocgcore-wasm@0.1.7`. Distributing it means offering the
corresponding AGPL source. That source is:

| Component | Repository | Commit |
|---|---|---|
| ocgcore-wasm (glue + build script) | https://github.com/n1xx1/ocgcore-wasm | `70003ac4ffc55c32f4061d405a926a693ee2cc6a` |
| ygopro-core (submodule `cpp/ygo`) | https://github.com/edo9300/ygopro-core | `1e3bcfd95560eea7bddd00ef79a13b247d9a6585` |

## Rebuild (not run in this POC: no emscripten on the dev machine)

Emscripten is required. The Docker image avoids a local install:

```sh
git clone https://github.com/n1xx1/ocgcore-wasm.git && cd ocgcore-wasm
git checkout 70003ac4ffc55c32f4061d405a926a693ee2cc6a
git submodule update --init --recursive   # checks out ygopro-core 1e3bcfd
docker run --rm -v "$PWD":/src -w /src emscripten/emsdk:latest bash scripts/build.sh
# outputs lib/ocgcore.sync.{mjs,wasm} and lib/ocgcore.jspi.{mjs,wasm}
```

`scripts/build.sh` compiles Lua 5.4 + ygopro-core + `cpp/wasm.cpp` with `-Os --closure 1 -fwasm-exceptions
-sSUPPORT_LONGJMP=wasm -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web`. The engine uses the **sync** build: no JSPI,
no threads, no `SharedArrayBuffer`.

Not yet verified: that this rebuild is byte-identical to the npm artefact. Pin the emsdk version before relying on it.

## OCGCore modifications

None. The engine uses only the public OCG API exposed by ocgcore-wasm (`createDuel`, `duelNewCard`, `loadScript`,
`startDuel`, `duelProcess`, `duelGetMessage`, `duelSetResponse`, `duelQueryCount`, `destroyDuel`). Instrumentation
is Lua loaded through `OCG_LoadScript` (`src/engine/probe.ts`).

## Card data

`npm run data` (Python 3 standard library only) rebuilds `public/data/` from `vendor/`:

```sh
git clone https://github.com/ProjectIgnis/CardScripts vendor/CardScripts && git -C vendor/CardScripts checkout 35c181d29d86d0cb9b457069ba466c88dab3d20f
git clone https://github.com/ProjectIgnis/BabelCDB vendor/BabelCDB && git -C vendor/BabelCDB checkout 59c0a67a6b774af3bd43e506d31ab6946c01124e
git clone https://github.com/n1xx1/ocgcore-wasm vendor/ocgcore-wasm && git -C vendor/ocgcore-wasm checkout 70003ac4ffc55c32f4061d405a926a693ee2cc6a
npm run data
```
