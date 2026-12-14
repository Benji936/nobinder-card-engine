# Questions à valider juridiquement

Rien ici n'est un avis juridique. Ce sont les points que le POC ne peut pas trancher.

1. **AGPL et frontière NoBinder / moteur.** Le moteur (ygopro-core + CardScripts, AGPL-3.0) tourne dans une
   application séparée, chargée en iframe cross-origin, qui communique uniquement en JSON via `postMessage`.
   Cette séparation (deux dépôts, deux origines, Web Worker, aucune mémoire partagée) est un argument technique
   de « communication entre programmes distincts » au sens de la FAQ GPL, **pas une garantie**. À valider :
   le fait que NoBinder dépende fonctionnellement du moteur et l'affiche dans sa propre page en fait-il une
   œuvre combinée ?
2. **Article 13 AGPL (interaction réseau).** Les utilisateurs interagissent avec le moteur à distance (le
   navigateur exécute le code servi par `engine.nobinder.com`). Le code source correspondant, y compris les
   modifications et la version exacte des scripts servis, doit leur être proposé. Proposition : lien « Source »
   dans l'interface du moteur vers le dépôt public au tag déployé.
3. **Paquet npm `ocgcore-wasm` étiqueté MIT** alors que le `.wasm` contient ygopro-core (AGPL). Nous traitons le
   binaire comme AGPL. À confirmer, et confirmer que l'offre de source doit inclure ygopro-core `1e3bcfd`.
4. **BabelCDB sans licence déclarée.** Le dépôt ne contient aucun fichier LICENSE. Par défaut, aucun droit de
   redistribution n'est accordé. Le POC redistribue un extrait (identifiants, statistiques, noms anglais).
   Options : demander une autorisation à Project Ignis, ou reconstruire les données depuis la base de NoBinder
   (qui a déjà ses propres données cartes) en ne gardant que les champs nécessaires au moteur.
5. **Données Konami.** Noms de cartes et mécaniques. Les textes et images ne sont pas utilisés par le moteur.
   À valider avec la politique déjà appliquée par NoBinder pour ses pages cartes.
6. **Marques.** « Project Ignis », « EDOPro » : citer comme sources, sans laisser entendre un partenariat.
7. **Licence du code propre au moteur.** Proposé : AGPL-3.0-or-later (fichier `LICENSE`), obligatoire de fait
   puisque le moteur est une œuvre dérivée d'ygopro-core et charge les scripts AGPL.
