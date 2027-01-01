# Integration with NoBinder

## Combo simulator embed (`embed.html`) — preview only

NoBinder's Combos tab frames this repo's own simulator in a cross-origin iframe, in deck mode. NoBinder never imports
engine code: the two talk JSON over `postMessage` (sim embed contract v1, below). The legal questions in
`LEGAL-QUESTIONS.md` still block a production release; this targets NoBinder's preview.

### Run it locally

```
npm run dev:embed        # the engine on http://localhost:5175 (embed.html, sim.html, ...)
npm run dev:embed-host   # demo-embed/ on http://localhost:5176: a stand-in host that sends sim:open with a real deck
```

NoBinder's dev server (`http://localhost:5173`) can frame `http://localhost:5175/embed.html` with
`VITE_ENGINE_ORIGIN=http://localhost:5175`. In dev the allowlist defaults to `http://localhost:5173,http://localhost:5176`.
Needs `public/data/` (`npm run data`).

### What the page does

- **Deck locked.** The Main and Extra Deck are the lists from `sim:open` (SimSetup `main`/`extra` `mode:"list"`, no
  extra Fusion Monsters). The region and banlist come from `format`. There is no deck, format or "My combos" picker.
  An empty hand offers "Draw 5 from your deck"; the card search on the right still adds any card to the hand (not a step).
- **Deck-only** (`cards:"deck"` in `sim:open`; missing or `"all"` = every card). The search lists the Main Deck, with the
  copies left; there are no opponent cards, no Extra Deck additions and no "not in your Extra Deck" suggestions. A card
  added later joins the opening hand: the copy leaves the Deck and every step is played again. If a step no longer fits,
  nothing changes and the screen says which step. `SimSession` refuses anything else (`src/engine/deckonly.ts`). A saved
  combo that uses more than the deck opens as a replay. `mode:"free"` is ignored with `cards:"deck"`.
  This is a plan rule for the host's screen, not a security boundary: `sim.html` is public and has every card.
- **Buttons the host can offer** (`offers` in `sim:open`): `"import"` shows Import deck in the top bar and posts
  `sim:import`; `"plans"` shows See plans under the deck-only search and posts `sim:plans`. The host answers an import
  with a new `sim:open`. `"links"`: a click on the Source link posts `sim:link {url}` and the host opens it (Discord).
- **What a host can leave out** of `sim:open`, each on unless `false`: `save` (the Save combo button), `deckAdds` (the
  save form's "add to your deck" ticks: `adds` is then always `[]`), `video` (the video button in Show).
- **Loading.** The deck's own scripts and the shared ones load first (`data/s/<hash>/`); any other script the core asks
  for is fetched when it asks. "Show"-type checks on every card load the whole set in the background.
- **Save** (top bar) opens a small form: the name, and the cards the combo uses beyond the deck list (each copy over
  what the list holds: cards added from the search, Extra Deck monsters brought in). Ticked ones are sent in `adds`
  (`+ Main` or `+ Extra` is shown by card type; NoBinder places them by type). The iframe posts `sim:save` and waits for
  `sim:saved`: on `ok` it clears dirty, otherwise it shows `message` and keeps the form open.
- **Banlist.** `format.banlist` is the list NoBinder pinned. Without one, a TCG deck plays on the newest list in the
  engine's own data, and the top bar names it.
- **Back** posts `sim:close`. NoBinder decides whether to ask about unsaved changes (it has `sim:dirty`).
- **Restore.** `combo` in `sim:open` replays its `setup`+`log` on the deck as it is now (Extra Deck monsters the combo
  brought in are kept). If the deck changed and an answer no longer fits, the line stops there and says so.
- **Replay** (`mode:"replay"`) opens the Show view paused at the start: read-only stepping, play/pause, speed; its
  Close button posts `sim:close`.
- **Free mode** (`mode:"free"`, for NoBinder's Decks tab outside a deck): `deck` and `format` are ignored; the
  standalone Format and Deck pickers show (default Deck: every card). Save sends `combo` with `free: true` and
  `banlist` (name), `adds: []`; NoBinder asks which deck to store it in. A `free` combo opened later from a deck keeps
  its own deck and banlist, since its steps were made on them.
- `locale` is accepted and ignored: the simulator is English only.
- The "Source · AGPL" link (AGPL sec. 13) sits in the bottom-left corner in every mode.
- No localStorage for combos (NoBinder stores them); view settings (search panel, auto position) still persist.

### Bridge (`src/sim/embed.ts`)

- Allowlist: `VITE_ALLOWED_ORIGINS`, comma-separated (`.env.production` holds the production list): exact origins, or
  `https://*.<suffix>`, which matches https with exactly one DNS label before the suffix and no port
  (`https://555790b8.nobinder.pages.dev`, not `nobinder.pages.dev`, `evil-nobinder.pages.dev`, `a.b.nobinder.pages.dev` or
  `x.nobinder.pages.dev.evil.com`). Replies still go to the parent's exact origin, never `*`.
- Every message: `event.source` must be `window.parent` and `event.origin` in the allowlist; once one origin has
  spoken, only that one. `v` must be 1; unknown `type` is ignored.
- Replies go to that exact origin, never `*`.
- `sim:ready` is sent at load, before the engine has loaded (it takes `sim:open` at once and applies it when ready).
  To address it, the iframe needs its parent's origin before the parent speaks: it takes
  `location.ancestorOrigins[0]` (Chrome, Safari), else `?parentOrigin=` in the iframe URL, else `document.referrer`
  (Firefox). So NoBinder must not set `referrerpolicy="no-referrer"` on the iframe, or must pass `?parentOrigin=`.
  If none is known, `sim:ready` waits until the parent's first message.
- `sim:loading`: `engine 0` at load, `deck 50` while the duel is built, `deck 100` when ready. (No per-script progress:
  the worker loads the scripts in one go.)
- `sim:error` codes: `DATA` (card data failed to load), `UNKNOWN_CARD` (a deck id the engine has no data for: message
  lists them), `ENGINE` (the duel could not be built).

### Iframe attributes NoBinder should use

`sandbox="allow-scripts allow-same-origin allow-popups allow-modals"`: scripts and the worker, Cache Storage (same
origin is the engine's, not NoBinder's) and the Source link opens a new tab. Nothing uses `confirm()` any more.

### Inside a Discord activity

`npm run build:discord -- <application id>` builds for one activity; deploy `dist/` to its own branch address. In the
Developer Portal, map `/engine` to that address and `/img` to the card image bucket, before `/`. The activity frames
`/.proxy/engine/embed` (not `embed.html`: Pages redirects it and the prefix is lost). Engine and activity then share one
origin. Checked in Discord's desktop app on 2027-01-01: WebAssembly, the worker, images and Cache Storage work;
`confirm()` and the clipboard are blocked.

### Deploy (Cloudflare Pages)

Deployed for NoBinder's preview (2026-12-20): Pages project `nobinder-engine` (production branch `main`), at
`https://nobinder-engine.pages.dev` (`/embed.html` redirects to `/embed`). It was uploaded with
`npm run build && npx wrangler pages deploy dist --project-name=nobinder-engine --branch=main` from
`claude/sim-embed-e83af5` @ 2845f89. It has no Git connection and no custom domain. NoBinder's `nobinderapp` project has
`VITE_ENGINE_ORIGIN=https://nobinder-engine.pages.dev` in its **preview** environment only.


A separate Pages project (not NoBinder's), e.g. `nobinder-engine`, on this repo:

- Build command: `npm ci && npm run data && npm run build`; output directory `dist`. `npm run data` needs the vendored
  sources (`vendor/`, see README) and Python 3, so in practice a CI job (GitHub Actions) builds and runs
  `wrangler pages deploy dist` rather than Pages' own build.
- Env: `VITE_ALLOWED_ORIGINS` is read from `.env.production`; override it in the project's environment if needed.
- Headers: `public/_headers` (copied to `dist/`):
  `Content-Security-Policy: frame-ancestors https://nobinder.com https://www.nobinder.com https://*.nobinder.pages.dev https://*.nobinderapp.pages.dev http://localhost:5173`,
  plus `nosniff`, `Referrer-Policy`, `Cross-Origin-Resource-Policy: same-origin`, long cache for `/assets/*`.
  No COOP/COEP: the wasm build is single-threaded (no SharedArrayBuffer) so the worker needs no cross-origin isolation,
  and COEP would block the card images from NoBinder's R2 bucket. Keep this list and `VITE_ALLOWED_ORIGINS` in step.
- `data/scripts.json` (~34 MB) is over Cloudflare Pages' 25 MiB file limit: `npm run build` splits it into
  `data/scripts-N.json` parts under 20 MiB, listed in `data/version.json` (`scriptParts`); the workers merge them
  (`src/scripts-data.ts`). Dev still serves the whole file.
- Every preview of NoBinder's Pages projects (`nobinder`, web; `nobinderapp`, app) may embed the engine: branch aliases
  and per-commit hosts such as `https://555790b8.nobinder.pages.dev`, through `https://*.nobinder.pages.dev` and
  `https://*.nobinderapp.pages.dev`.
- Needs the owner's yes: creating the Pages project (and a custom domain such as `engine.nobinder.com`, then
  `VITE_ENGINE_ORIGIN` on NoBinder's side).

### Contract v1

The shared contract (NoBinder ⇄ engine) is kept in the coordinating sessions' notes as `sim-embed-contract.md`.
In short: engine → parent `sim:ready`, `sim:loading {phase,pct}`, `sim:dirty {dirty}`, `sim:save {requestId,combo,adds}`,
`sim:close`, `sim:error {code,message}`; parent → engine `sim:open {deck,format,combo,mode:"edit"|"replay"|"free",locale,name}`,
`sim:saved {requestId,ok,message?}`. All carry `v: 1`. Combo = `{engine:"ocgcore", name, setup, log, hand, steps:[{card,act,text}],
board:{m1..m5,emzL,emzR,s1..s5,fs → {card,pos}}, gy, banished, versus}`.

---

# Proposition d'intégration future dans NoBinder (search API, earlier proposal)

Rien de ceci n'est implémenté côté NoBinder : le POC n'a pas touché au dépôt TradeMarket.

## Architecture cible

```
nobinder.com (Vue, propriétaire)                engine.nobinder.com (AGPL, dépôt public séparé)
  └─ composant <CardEngineFrame>   postMessage   ├─ src/bridge.ts  (allowlist d'origines)
       iframe cross-origin   ───────JSON───────► ├─ src/host.ts    (file, timeout, restart)
       aucun import du moteur ◄─────────────────  └─ Web Worker → ocgcore.wasm + scripts Lua
```

- Déploiement : Cloudflare Pages, projet distinct de NoBinder, `VITE_ALLOWED_ORIGINS=https://nobinder.com,https://preview.nobinder.pages.dev`.
- En-têtes : `Content-Security-Policy: frame-ancestors https://nobinder.com https://preview.nobinder.pages.dev`
  (empêche les autres sites d'embarquer le moteur), `Cross-Origin-Resource-Policy: same-origin`.
- Lien « Source » visible dans l'iframe vers le tag du dépôt public (AGPL art. 13).

## Côté NoBinder (petit, propriétaire)

Un module `frontend/src/lib/engine/` (règle du repo : logique testable dans `lib/`) :

- `client.js` : crée l'iframe cachée à la demande, attend `ready`, envoie des requêtes avec `requestId`, résout des
  promesses, vérifie `event.origin` et `event.source`, gère `progress`, `CANCEL`, timeout côté client.
- `client.test.js` : tests avec un faux `window` (pas besoin de `@vue/test-utils`).
- Composants : un panneau « Ce que cette carte peut chercher / invoquer » sur la page carte et dans le Deck Builder,
  qui n'affiche que les résultats `complete: true` comme listes exhaustives et marque les autres « partiel ».

Les quatre fichiers de langue (`en/de/fr/it`) bougent ensemble pour chaque libellé.

## Pré-calcul plutôt que calcul à la demande

Les requêtes Deck/Extra Deck prennent 2 à 4 s, GY/HAND/REMOVED 6 à 20 s (voir rapport). Pour une page carte, le
plus efficace est de pré-calculer hors ligne (Node, même code) et de servir des JSON statiques :

1. `scripts/build-index.ts` sur tout le catalogue, une fois par version de CardScripts (≈ 13 600 scripts) ;
   parallélisable par processus. Sortie : relations directes et inverses par carte.
2. Les JSON sont publiés avec le moteur (`engine.nobinder.com/data/relations/<id>.json`) ; NoBinder les lit comme
   des données, le moteur interactif ne sert qu'aux questions dépendantes d'un état (Summon Finder avec matériaux
   choisis, `VALIDATE_INTERACTION`, Deck réel de l'utilisateur).

Question juridique ouverte : le statut des JSON générés (sortie d'un programme AGPL à partir de scripts AGPL) — voir
`LEGAL-QUESTIONS.md`.

## Étapes proposées

1. Valider les questions juridiques (bloquant pour toute mise en ligne).
2. Dépôt public `nobinder-card-engine`, CI : `npm run data`, `npm test`, build, déploiement Pages.
3. Index complet hors ligne + mesure de couverture (cartes `CONDITIONAL` / `UNSUPPORTED`).
4. Client `lib/engine` + un premier panneau sur la page carte (lecture d'index uniquement).
5. Summon Finder interactif dans le Deck Builder (iframe + Worker).
