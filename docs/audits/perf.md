# Performance — audit en cours

## Lot 1 : bundles et vue Notes (28 novembre 2026)

Base : `fad036e` (version 0.255.7), machine de développement partagée et chargée ; build Vite de production. Les tailles ci-dessous sont des octets de fichiers minifiés et leur gzip niveau 9, pas des transferts réseau mesurés. Le total initial est la fermeture des imports statiques du manifeste Vite, CSS comprise ; les imports dynamiques en sont exclus. Cette méthode ne compte ni les polices ni les images ni les ressources de `public`.

| Mesure | Avant | Après | Écart |
| --- | ---: | ---: | ---: |
| JS + CSS initiaux | 3 078 935 | 2 955 900 | −123 035 (−4,0 %) |
| JS + CSS initiaux gzip | 798 575 | 769 814 | −28 761 (−3,6 %) |

La vue Notes est désormais chargée à la demande, avec le même indicateur de chargement différé que les autres vues. L'éditeur riche était déjà chargé séparément. Le chunk JS initial reste important (2 113 268 octets ; 628 463 gzip) ; le CSS initial pèse 842 632 octets (141 351 gzip). Les plus gros chunks différés comprennent la prévisualisation PPTX (1 350 964 octets) et Mermaid (664 475 octets).

La référence avant a été vérifiée par un second build sur un worktree détaché strictement figé au commit `fad036e` : il reproduit exactement les mêmes chiffres. Aucun gain de temps d’affichage ou de débit réseau ne peut être déduit de ces tailles.

### Reproduction

Dans deux worktrees isolés, respectivement à la base et au commit à mesurer, installer les mêmes dépendances et exécuter :

```sh
npm run build -- --manifest
node scripts/perf/bundles.mjs > /tmp/noyau-bundles.json
```

Le script exige le manifeste Vite et affiche chaque chunk, sa taille et son appartenance au graphe statique initial. Pour la base antérieure à ce script, copier uniquement `scripts/perf/bundles.mjs` depuis le worktree mesuré, sans modifier les sources compilées. `build-safe` conserve éventuellement des anciens fichiers dans `dist` : seul le manifeste du build courant est pris en compte.

### Reste à mesurer et corriger

- **Élevé :** mesurer l'interaction mobile CPU ×4 / 4G, les listes longues, la stabilité des animations et la mémoire en longue durée ; aucune affirmation de 60 i/s ou d'absence de fuite.
- **Élevé, non évalué :** latence serveur, accès JSON synchrones, scans, polling, WebSocket et contre-pression, CPU/mémoire avec 20 agents, démarrage. Ne pas utiliser les données réelles pour les scénarios synthétiques.
- **Élevé :** Lighthouse et INP du site, suivi terrain et optimisation des images et polices ; INP exige des interactions représentatives, il ne peut être extrapolé du seul chargement.
- **Moyen :** examiner d'autres vues et dépendances initiales sans changer le comportement.
- **Moyen, non évalué :** stratégie service worker/cache et expérience d'onglets ouverts pendant les mises à jour.

## Mesures exploratoires navigateur : méthode

`scripts/perf/browser.mjs` ouvre un nouveau contexte Chromium par passage, sans service worker, écran 390 × 844, CPU ×4 et réseau émulé 150 ms / 1,6 Mbit/s descendant / 750 kbit/s montant. Les métriques sont relevées cinq secondes après l'événement `load`, sur serveur local isolé : FCP, LCP, CLS par fenêtres de session, temps `load` et transferts des ressources terminées au moment du relevé. La médiane de cinq passages limite certains aléas mais ne suffit pas à caractériser la dispersion sur des appareils réels. Aucun clic n'est simulé : ni INP, ni délai de première interaction, ni score Lighthouse ne sont mesurés. Ce ne sont pas des Core Web Vitals de terrain. La machine étant partagée et chargée, ces chiffres constituent un diagnostic indicatif, pas une comparaison avant/après.

Exemple, après construction du site et démarrage d'un serveur HTTP local sur le port isolé 5386 :

```sh
npm run build:site -- --out /tmp/noyau-perf-site --no-demo
python3 -m http.server 5386 --bind 127.0.0.1 --directory /tmp/noyau-perf-site
```

Dans un autre terminal :

```sh
node scripts/perf/browser.mjs http://127.0.0.1:5386/ 5
```

### Site statique, accueil anglais

Sur cinq chargements à froid du site généré localement sans démo, la médiane était de **1 416 ms FCP**, **1 416 ms LCP**, **0 CLS**, **1 759 ms load** et **226 060 octets de ressources terminées**. Les LCP allaient de 1 168 à 1 752 ms. Le serveur HTTP Python ne reproduit pas Cloudflare ni sa compression ; le trafic transféré, les résultats de terrain et le déploiement peuvent différer. Les polices Inter et JetBrains Mono sont locales avec `font-display: swap`; Inter est préchargée. Les images WebP possèdent des dimensions et les captures non prioritaires sont différées. Le site n'a pas été modifié ni déployé pendant cette mesure.

### Application, mode démo, après lot 1

Avec `vite preview` sur le port isolé 5387 et `/?demo=1`, les cinq passages donnent une médiane **FCP 2 572 ms**, **LCP 6 352 ms**, **CLS 0,285**, **load 5 364 ms**, **1 027 130 octets de ressources terminées**. LCP varie de 6 096 à 7 468 ms. La mesure inclut le démarrage de la démo et son écran initial ; il faut identifier les éléments responsables du déplacement avant de conclure sur les utilisateurs authentifiés ou de modifier la mise en page. Priorité élevée : approfondir la stabilité visuelle et le LCP avec profils et données synthétiques réalistes, puis mesurer avant/après une éventuelle correction. Ce résultat n'est pas une mesure avant/après de l'optimisation Notes.
