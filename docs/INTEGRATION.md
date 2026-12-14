# Proposition d'intégration future dans NoBinder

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
