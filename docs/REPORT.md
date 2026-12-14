# Rapport de faisabilité — NoBinder Card Intelligence Engine (POC)

Date : 2026-12-13. Toutes les durées ci-dessous sont **mesurées** (desktop Windows 11, Node 22.12, Chromium du
panneau navigateur de l'app Claude) sauf mention « estimation ». Mobile : mise en page vérifiée à 375 px,
**performances mobiles non mesurées** (aucun appareil disponible).

## Résumé

OCGCore fonctionne comme moteur d'interrogation dans le navigateur, sans modification, avec les scripts Lua
officiels. Le moteur ne « filtre » pas pour nous : on construit un état de jeu, on joue l'action, et on lit la liste
de candidats que le moteur propose au joueur (`MSG_SELECT_CARD`, etc.). Les quatre scénarios clés (tutorat,
invocation, envoi au GY, réanimation) et le Summon Finder Synchro/Xyz/Link marchent sur **le catalogue complet**.
Deux limites structurantes : (1) une zone pleine de milliers de cartes actives (GY, main) fait exploser le temps de
calcul du moteur, d'où le traitement par lots ; (2) un appel moteur bloqué ne peut pas être interrompu, seul le
Worker peut être tué.

## 1. Investigation (phase 1)

| Projet | État | Licence | Verdict |
|---|---|---|---|
| [edo9300/ygopro-core](https://github.com/edo9300/ygopro-core) | actif | AGPL-3.0 | le moteur |
| [n1xx1/ocgcore-wasm](https://github.com/n1xx1/ocgcore-wasm) | actif (dernier commit 2026-11-17, npm 0.1.7) | MIT (wrapper) + AGPL (wasm) | **retenu** : build `sync` sans JSPI ni threads, API typée complète, 0,92 Mo |
| [ProjectIgnis/CardScripts](https://github.com/ProjectIgnis/CardScripts) | actif (commit du jour) | AGPL-3.0 | scripts officiels, 13 904 fichiers utilisés |
| [ProjectIgnis/BabelCDB](https://github.com/ProjectIgnis/BabelCDB) | actif | **aucune licence** | 14 917 cartes (cards.cdb + release-*.cdb) |
| [ProjectIgnis/ScriptChecker](https://github.com/ProjectIgnis/ScriptChecker) | 2026-09 | MIT | natif C++ ; même principe que notre chargement (carte factice + `initial_effect`), réutilisé comme idée |
| koishipro-core.js (npm) | actif | MIT | cœur YGOPro (Fluorohydride), **pas** EDOPro : scripts Ignis incompatibles |
| ygocore (npm) | abandonné (2022) | MIT | écarté |

Mécanismes d'interrogation disponibles via l'API publique :
- `duelNewCard` place n'importe quelle carte dans n'importe quelle zone ; `initial_effect` s'exécute à la création.
- `MSG_SELECT_IDLECMD` liste ce que le joueur peut faire (activer, invoquer, **invocations spéciales possibles par procédure**).
- Chaque `MSG_SELECT_*` donne la liste complète des candidats **avant** la réponse ; `MSG_HINT(SELECTMSG)` donne le sens
  (`HINTMSG_ATOHAND`…) ; `MSG_MOVE` donne la raison (`REASON_COST`, `REASON_EFFECT`…) ; `MSG_BECOME_TARGET` signale un ciblage.
- `OCG_LoadScript` charge du Lua arbitraire dans le duel : la sonde (`src/engine/probe.ts`) enveloppe
  `Card.RegisterEffect` et `Duel.SetOperationInfo` et renvoie du JSON via `Debug.Message`. **Aucune modification d'OCGCore.**
- Ce qui manque : pas de snapshot/clone d'un duel (chaque branche est rejouée depuis zéro), pas d'interruption d'un
  `duelProcess` en cours.

## 2. Ce qui a été construit

- Runtime : wasm dans un Web Worker, données versionnées (Cache API, clé = hash du contenu), cache de résultats IndexedDB.
- Joueur headless : réponse légale par défaut à chaque type de prompt ; stratégie pilotable.
- Explorateur : actions offertes par le moteur → une partie rejouée par action et par choix (`SELECT_OPTION`,
  `ANNOUNCE_NUMBER`), bornée (`maxBranches`, timeout).
- Universal Card Pool : catalogue complet par zone source, par lots, monstres/magies/pièges séparés.
- Summon Finder : matériaux sur le terrain, tout l'Extra Deck (2 301 monstres), liste native du moteur + rejeu
  pour obtenir les matériaux réellement utilisés.
- API TypeScript, protocole JSON, démo 7 onglets, page externe cross-origin (iframe), 19 tests, benchmarks, index inverse.

## 3. Mesures

### Ressources

| Ressource | Brut | Brotli | Gzip |
|---|---|---|---|
| `ocgcore.sync.wasm` | 0,92 Mo | 0,25 Mo | 0,32 Mo |
| `scripts.json` (13 904 scripts) | 32,7 Mo | 2,23 Mo | 5,06 Mo |
| `cards.json` (14 917 cartes) | 0,88 Mo | 0,22 Mo | 0,30 Mo |
| `relations.json` (9 cartes indexées) | 2,5 Mo | 0,04 Mo | 0,06 Mo |

Chargement navigateur (localhost, Cache API chaud) : données 180–270 ms, instanciation wasm 6–9 ms.
Node : parse JSON 200 ms, wasm 10–12 ms. Premier chargement réseau réel : non mesuré (≈ 2,7 Mo brotli à télécharger).

### Universal Card Pool, zone Deck (Reinforcement of the Army, `npm run bench`)

| Cartes dans le Deck | Création du duel | Analyse | Candidats | Heap wasm |
|---|---|---|---|---|
| 100 | 49 ms | 43 ms | 2 | 16 Mo |
| 1 000 | 104 ms | 118 ms | 54 | 16 Mo |
| 5 000 | 434 ms | 482 ms | 227 | 33 Mo |
| 10 000 | 793 ms | 967 ms | 421 | 69 Mo |
| 14 673 (tout) | 1 188 ms | 1 534 ms | 625 | 100 Mo |

Le Deck se comporte linéairement : rien n'y est activable. Les autres zones non :

| Zone | Lot | Mesure |
|---|---|---|
| GRAVE | 1 000 cartes échantillonnées | 0,4 s |
| GRAVE | 2 000 cartes | > 60 s (interrompu) |
| GRAVE | 1 000 cartes contiguës (même archétype) | ~9 s par lot |
| HAND | 2 000 | 4,6 s |
| HAND | 250 dont *Secrets of Dark Magic* + *Demise* | **ne termine pas** (énumération des combinaisons de matériaux Rituel/Fusion sur toute la main) |

D'où : lots de 100 (GY), 250 (main, bannies), Deck/Extra entiers, et monstres/magies/pièges jamais dans le même lot.

### Requêtes sur le catalogue complet (`benchmarks/results/queries.md`)

| Carte | Source | Temps | Candidats | Complet |
|---|---|---|---|---|
| Reinforcement of the Army | DECK | 2,1 s | 614 | oui |
| One for One | DECK | 2,5 s | coût : main ; effet : 652 | oui |
| Foolish Burial | DECK | 2,0 s | 7 121 | oui |
| Monster Reborn | GRAVE | 10,9 s (navigateur 9,2 s) | 6 523 | oui |
| Pot of Avarice | GRAVE | 10,9 s | 9 295 (exactement 5) | **non** : 50 lots sans action et minimum 5 (voir § 5) |
| Burial from a Different Dimension | REMOVED | 4,3 s | 9 296 (1 à 3) | oui |
| Emergency Teleport | DECK | 2,0 s | 80 | oui |
| Sage with Eyes of Blue | DECK | 2,5 s | 39 (déclencheur d'Invocation Normale) | **non** : 2ᵉ effet inatteignable |
| Reasoning | DECK | 9,9 s | 12 branches (niveau déclaré) | oui |
| Super Polymerization | EXTRA | 0,6 s | — | **non** : aucun matériau dans l'état généré |
| Dark Magician | DECK | 1,2 s | aucun effet | oui |
| One for One | HAND | 4,2 s | 7 121 coûts / 650 cibles | oui |
| Lonefire Blossom | DECK | 4,6 s | Invocation Normale + ignition terrain : 197 Plantes | oui |
| Destiny HERO - Malicious | DECK | 3,4 s | ignition GY : 1 (sa propre copie) | oui |

Les deux dernières lignes viennent d'une correction tardive : l'analyse ne gardait que la première zone de départ
offrant une action. Un monstre invocable normalement s'arrêtait donc à la main et ses effets terrain/GY/bannis
restaient `CONDITIONAL` à tort. Toutes les zones de départ sont désormais essayées et fusionnées ; la carte analysée
reste aussi dans le pool hors de sa zone de départ (Malicious invoque une autre copie de lui-même).

Requête identique servie depuis IndexedDB : 1 ms. Requête répétée sans cache dans le même Worker : 2,0 s (pas de
réutilisation d'état possible sans snapshot).

### Summon Finder (Extra Deck complet, 2 301 monstres)

| Matériaux | Découverte | + rejeu de 10 | Résultats |
|---|---|---|---|
| Junk Synchron (Syntoniseur 3) + Gene-Warped Warwolf (4) | 0,36 s | 0,86 s | 52 Synchro, 38 Link |
| Gagaga Magician + Goblindbergh (deux niv. 4) | 0,26 s | 0,75 s | 107 Xyz, 61 Link |
| + Mystic Tomato | 0,31 s | 0,79 s | 138 Xyz, 99 Link, 2 Fusion de contact |
| Effect Veiler seul | 0,26 s | 0,65 s | 5 Link-1, aucun Synchro/Xyz |

Le moteur applique ses propres règles : avec Syntoniseur 3 + non-Syntoniseur 4 il propose aussi les Synchro
« négatifs » Ursarctic de niveau 1 (4 − 3). Aucun code du POC ne connaît cette règle.

Index inverse (9 cartes, zones naturelles) : 57 s, 33 572 relations, 9 296 cartes cibles.

## 4. Réponses aux questions

**Peut-on exploiter OCGCore comme moteur d'interrogation plutôt que comme simulateur ?** Oui. Le duel reste un
vrai duel, mais on ne s'intéresse qu'aux listes de choix qu'il produit. Preuve : `tests/engine.test.ts` compare la
liste de Reinforcement of the Army à un calcul indépendant sur la base (Guerrier niv ≤ 4) — identique, alors que
le moteur n'a jamais reçu ce critère.

**Sans modifier OCGCore ?** Oui pour tout le POC. Modifications utiles pour un produit (non indispensables) :
(a) clone/snapshot d'un duel pour brancher sans rejouer (gain ≈ ×2 à ×10 sur les cartes à options) ;
(b) un budget d'instructions Lua (`lua_sethook`) ou un compteur dans `duelProcess` pour couper proprement les
évaluations combinatoires au lieu de tuer le Worker ; (c) éventuellement une API pour évaluer un filtre Lua sur un
groupe hors flux de jeu (statut `FILTER_MATCHED`, non implémenté).

**Peut-on simuler un environnement contenant toutes les cartes ?** Dans le Deck et l'Extra Deck : oui, en un seul
duel (14 673 cartes, 100 Mo de heap wasm). Dans le GY, la main ou les bannies : non en un seul duel, oui par lots.
Coût : 4 à 11 s par requête au lieu de 2 s.

**Peut-on récupérer toutes les cartes éligibles avant une sélection ?** Oui : chaque prompt contient la liste
complète des candidats avant la réponse. Réserve : cette liste dépend de l'état et des choix précédents (le joueur
headless prend le premier candidat d'un coût, par exemple), et des filtres de groupe (« noms différents ») sont
évalués lot par lot.

**Catégories correctement explorées.** Recherche (Deck → main), invocation spéciale (Deck, main, GY, bannies),
envoi au GY, retour au Deck (ciblage multiple exact), bannies → GY, coûts de défausse/envoi, déclencheurs
d'Invocation Normale, ignitions depuis le terrain, le GY ou les bannis (chaque zone de départ est essayée), choix d'options et de nombres, procédures Synchro/Xyz/Link (et Fusions de contact).

**Catégories qui exigent des scénarios spécifiques.** Effets demandant des cartes sur le terrain (2ᵉ effet de Sage,
Super Polymerization : `CONDITIONAL`, démontré possible via `VALIDATE_INTERACTION` avec un état fourni) ;
déclencheurs sur d'autres événements (envoyé au GY, détruit, ciblé) ; effets rapides en réponse à l'adversaire ;
Magies Fusion/Rituel (matériaux) ; effets continus (listés, statut `UNSUPPORTED`) ; effets dépendant de l'ordre du
Deck (Reasoning : une seule résolution concrète par branche, la carte excavée dépend de l'ordre).

**États de jeu qui modifient les possibilités (tests).** Un verrou continu adverse (Vanity's Fiend : « aucun joueur ne
peut Invoquer Spécialement ») retire l'action de Monster Reborn et de One for One, et vide le Summon Finder. Cinq
Zones Monstre pleines retirent Monster Reborn. Ces deux cas passent par `field` / `opponentField` du scénario, sans
règle codée : c'est le moteur qui refuse l'action.

**Modifications indispensables du moteur.** Aucune.

**Performances compatibles avec un usage interactif ?** Deck/Extra : oui (2–3 s ; Summon Finder < 1 s). GY/main/
bannies : limite (4–11 s, avec barre de progression). Recommandation : **pré-calculer** l'index hors ligne (même
code en Node, parallélisable) et réserver le moteur interactif aux questions dépendantes d'un état (Summon Finder,
validation d'interaction). Premier chargement : ≈ 2,7 Mo brotli, à charger à la demande seulement.

**Peut-on garantir la complétude ?** Seulement relativement à : (1) l'état de jeu généré, (2) le catalogue complet de
la zone, (3) les branches explorées. Le POC le dit dans chaque réponse (`complete`, `incompleteReasons`,
`validation`). Jamais de garantie absolue : un effet peut exister dans un état que nous ne construisons pas.

**Charge pour un produit exploitable (estimation).**

| Chantier | Estimation |
|---|---|
| Générateur d'états par type de déclencheur (GY, destruction, ciblage, terrain), Magies Fusion/Rituel | 3–4 semaines |
| Index complet hors ligne, CI par version de CardScripts, mesure de couverture | 1–2 semaines |
| Patch moteur optionnel (snapshot + budget d'instructions), build emscripten reproductible | 1–2 semaines |
| Client NoBinder (`lib/engine`, iframe, i18n ×4) + panneaux page carte / Deck Builder | 1–2 semaines |
| Questions juridiques (AGPL, BabelCDB) | hors développement, bloquant |

## 4 bis. Remplissage automatique des conditions (passe forcée)

Quand un effet activable n'est jamais proposé dans le scénario naturel, une seconde passe le teste quand même :

- La sonde Lua force la condition d'activation à vrai.
- Chaque effet déclencheur ou rapide reçoit un clone en effet d'ignition, offert en Main Phase.
- Une Magie/Piège activée sur un événement devient une activation libre.
- Le terrain est rempli des deux côtés : monstres sans effet, un monstre à effet inerte (Effect Veiler), une carte posée, ainsi que GY, main et bannis.

Le coût, les cibles et la résolution restent ceux du vrai script. Les résultats de cette passe portent `forced: true` et le statut `CONDITIONAL`, et l'interface les affiche « Condition forced ».

Exemples, tous couverts par les tests :

- Sangan (déclencheur GY) : 4 155 monstres ≤ 1500 ATK.
- 2ᵉ effet de Sage : 8 Blue-Eyes.
- Mirror Force : détruit les monstres adverses.
- Blue-Eyes Alternative : cible un monstre adverse.

Limites :

- Un effet dont la cible ou le coût lit l'événement (`eg`, `re`) échoue en passe forcée et reste `CONDITIONAL`.
- Le plateau de test ne contient pas de monstre d'Extra Deck.
- Les cibles choisies sur le terrain sont des cartes du plateau, pas du catalogue.

Correctif associé : les effets sont désormais rattachés par leur index d'enregistrement, posé par la sonde sur l'objet effet. Les field ids ne sont pas stables entre l'enregistrement et l'activation. Les actions identiques (même type, description et zone) sont distinguées par leur rang.

## 5. Limites connues du POC

- Un seul joueur headless « choisir le premier » : les coûts à choix multiples ne sont pas tous explorés.
- Seuls les déclencheurs d'Invocation Normale sont provoqués ; pas d'invocation Flip, pas d'événements GY/destruction.
- Les deux duellistes ont un Deck minimal ; l'adversaire n'agit jamais (ses effets « main » ne sont pas testés).
- `ocgcore-wasm` active `enableUnsafeLibraries` (bibliothèques Lua `io`/`os`) ; sans système de fichiers wasm, sans
  effet ici, mais à désactiver dans un build maison.
- Comparaison avec EDOPro réel : faite indirectement (mêmes scripts, même cœur, résultats cohérents avec la base),
  pas de comparaison côte à côte avec le client EDOPro.
- Lots sans action : un lot où la carte n'offre aucune action est lu comme « aucune carte éligible dedans ». Exact
  pour une sélection de minimum 1 (signalé dans `limitations`). Pour un minimum > 1 (Pot of Avarice), des cartes
  éligibles moins nombreuses que le minimum dans un lot seraient perdues : le résultat est alors marqué incomplet.
- `scripts/build-index.ts` n'a pas de garde anti-blocage : un `duelProcess` bloqué fige Node. L'index complet hors
  ligne demandera un processus enfant par carte avec délai.
- Sans `VITE_ALLOWED_ORIGINS`, un build de production garde les origines localhost par défaut dans la liste blanche.
- Un bug de cache trouvé et corrigé pendant le POC : la clé du Cache API ne changeait pas lors d'une reconstruction
  des données ; elle inclut désormais un hash du contenu.
