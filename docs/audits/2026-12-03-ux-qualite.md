<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Audit UX, Qualité, Tests & CI/CD — Noyau 0.286.0

**Date** : 2026-12-03  
**Périmètre** : §6, §12 (infrastructure de tests), §13 (UX), §14 (design system), §15 (accessibilité), §16 (productivité), §17 (qualité du code), §18 (DX), §19 (CI/CD), §20 (installation/mises à jour), §21 (multiplateforme), §22 (ergonomie mesurable).  
**Méthode** : mesures directes sur le dépôt (`npm test`, `node scripts/i18n-check.mjs`, `npm run build`, `npm audit --audit-level=high --omit=dev`), inspection des workflows/configs, et audit Playwright en mode démo (`/?demo=1` et `/?demo=1&session=demo-atlas-checkout`) sur bureau (`1280×800`) et téléphone (`390×844`), thèmes sombre (`noyau`) et clair (`light`), avec `auditUi` (`e2e/ui-audit.mjs`) et inspection visuelle des captures.

---

## Notes par chapitre

| Chapitre | Note /10 | Synthèse factuelle |
|---|---|---|
| **§6 & §12 — Infrastructure & tests automatisés** | **8,0 / 10** | 437 fichiers de tests unitaires/intégration (`node --test`, **2397/2397** passés, 0 ignoré) + 196 specs Playwright E2E dont 92 intègrent `auditUi`. Manque : couverture de code avec seuils, exécution E2E en CI, fuzz/property-based testing. |
| **§13 — Ergonomie et UX** | **8,5 / 10** | Interface sobre et dense, 0 erreur console/page en démo (`desktop` & `mobile`, sombre & clair), palette `Ctrl+K` fonctionnelle (`auditUi` = `[]`), flux conversation/demandes/terminal cohérent. Défaut mesuré : cibles tactiles de 32 px sur le sélecteur d'agents mobile. |
| **§14 — Design system et cohérence visuelle** | **7,0 / 10** | Jetons `--ny-*` centralisés dans `src/design/tokens.css` (101 lignes) et thèmes sombre/clair complets, mais ~2 823 occurrences hexadécimales subsistent dans les CSS hors `tokens.css` (notamment `src/styles.css`, `theme-*.css`, `agent-conversation.css`). |
| **§15 — Accessibilité (a11y)** | **6,5 / 10** | `html[lang="fr"]`, `<main>` et `<nav>` présents, 0 bouton sans label, 0 `<img>` sans `alt`, 0 champ sans label, 117 règles `:focus-visible`, 61 `@media (prefers-reduced-motion)`. Manque : `axe-core` en E2E, lien d'évitement (« skip to content »), 2 `<h1>` simultanés sur l'accueil. |
| **§16 — Productivité** | **8,5 / 10** | Palette de commandes globale (`Ctrl+K` / `Ctrl+J`), raccourcis clavier contextuels, multi-projets, worktrees, diff inline avec commentaires, recherche dans les diffs (`Ctrl+F`), brouillons et reprise de session. |
| **§17 — Qualité du code et maintenabilité** | **5,0 / 10** | Monolithes critiques : `src/main.jsx` (12 313 lignes) et `server/index.js` (9 703 lignes), 147 `catch {}` silencieux (`src/` + `server/`), 0 linter/formatter (`eslint`/`prettier`), 0 typage statique (`tsconfig`/`jsconfig`). 0 `console.log` dans `src/`. |
| **§18 — Developer Experience (DX)** | **7,5 / 10** | `README.md` et `CONTRIBUTING.md` détaillés, `npm run dev`, `npm test`, `i18n-check.mjs`, `PW_PORT` isolé. Manque : `.nvmrc`/`.node-version`, `.env.example`, linter/typecheck, et collision de `.dist-next` lors de builds concurrents (`scripts/build-safe.mjs`). |
| **§19 — CI/CD et quality gates** | **6,5 / 10** | Actions épinglées par SHA, `ci.yml` exécute `npm test` (Linux+macOS), `i18n-check`, `build`, `install.sh` + `shellcheck`, syntaxe `install.ps1`. Manque : E2E Playwright en CI, lint/typecheck, seuils de couverture, budget de taille des bundles (chunk principal à 1 985 kB), `npm audit` en CI. |
| **§20 — Installation, distribution et mises à jour** | **8,0 / 10** | `install.sh` signé/hashé (`.sig`, `.sha256`), `install.ps1`, 12 scénarios `install-matrix`, Docker, `packaging/` (AUR, Homebrew, Winget), `noyau doctor/update/uninstall`. Écart : `README.md` annonce macOS « signed » alors que `desktop.yml` produit des builds non signés, et Linux desktop n'est pas en CI. |
| **§21 — Compatibilité multiplateforme** | **7,5 / 10** | Couche `server/platform/{linux,darwin,win32}.js` dédiée et testée, gestion CRLF/LF et WSL2, `ci.yml` sur Ubuntu/macOS/Windows. Pas d'exécution complète des tests E2E sur Windows/macOS. |
| **§22 — Ergonomie mesurable** | **8,0 / 10** | En mode démo : 0 erreur JS, palette accessible en 1 raccourci (`Ctrl+K`), navigation session/projets en 1 clic, `auditUi` vierge sur les sessions bureau et l'accueil mobile. Points mesurés à corriger : 3 cibles tactiles < 40 px sur session mobile, 1 carte orpheline sur la grille accueil bureau (13 cartes / 3 colonnes). |

---

## Tableau des constats

| ID | Gravité | Preuve (`fichier:ligne` ou mesure) | Impact | Correctif proposé | Effort |
|---|---|---|---|---|---|
| **UX-01** | **P1** | `src/mobile/mobile.css:117` — `auditUi` sur `/?demo=1&session=demo-atlas-checkout` (`390×844`) : 3 boutons à `32 px < 40` | Cibles tactiles du sélecteur d'agents sous le seuil mobile (40/44 px), erreur `auditUi` | Passer `.terminal-page .terminal-agent-switcher button` à `min-height: 40px` | **S** |
| **DX-01** | **P1** | `scripts/build-safe.mjs:10-11` — `.dist-next` et `.dist-old` fixes ; observé `ENOENT: .dist-next/assets/note-rich-editor-*.js.br` lors d'un build concurrent | Échec du build si deux processus/agents lancent `npm run build` dans le même dossier | Suffixer `.dist-next-${process.pid}` et `.dist-old-${process.pid}` | **S** |
| **DX-02** | **P1** | `src/demo/admin-demo.js:3` vs `src/main.jsx:29` — warning Vite au build (`package.json` importé avec et sans `with { type: "json" }`) | Avertissement de bundling Vite à chaque `npm run build` | Uniformiser `with { type: "json" }` sur les 4 imports (`src/main.jsx`, `admin-panel.jsx`, `native-app-store.js`, `admin-demo.js`) pour compatibilité Vite + Node ESM | **M** |
| **DOC-01** | **P1** | `README.md:76` (« macOS (signed…) and Linux ») vs `.github/workflows/desktop.yml:4,15-61` (`# Sans signature`, jobs `mac` + `windows` uniquement) | Information trompeuse pour les utilisateurs macOS/Linux | Aligner `README.md:76` sur l'état réel des builds desktop | **S** |
| **CODE-01** | **P1** | `src/main.jsx` (12 313 lignes), `server/index.js` (9 703 lignes), 147 `catch {}` silencieux (`git grep -n "catch\s*{\s*}" src/ server/`) | Maintenabilité difficile, revue coûteuse, erreurs potentiellement masquées | Découper progressivement en modules/routes dédiés et journaliser/typer les `catch` | **L** |
| **CI-01** | **P1** | `.github/workflows/ci.yml:1-81`, `package.json:1-121` — pas de job `test:e2e`, pas d'ESLint/Prettier, pas de typecheck, pas de `npm audit` | Régressions UI/a11y/contrats non bloquées automatiquement sur PR | Ajouter lint, `playwright test` (smoke démo + `auditUi`), et `npm audit` en CI | **M** |
| **PERF-01** | **P1** | `npm run build` : `.dist-next/assets/index-*.js` = **1 985,47 kB** (614,23 kB gzip) ; warning Vite > 500 kB ; `page.goto` à froid > 30 s en dev | Temps de chargement initial élevé et aucun budget de bundle en CI | Découper `src/main.jsx` par lazy loading des vues et poser un budget CI | **M** |
| **DS-01** | **P1** | `src/design/tokens.css:1-101` vs `2 823` couleurs hexadécimales hors `tokens.css` (`src/styles.css`: 1028, `theme-neutral.css`: 401, `theme-light.css`: 401, `agent-conversation.css`: 372) | Dérive visuelle possible entre anciennes et nouvelles vues | Migrer les couleurs résiduelles vers les jetons `--ny-*` et ajouter un contrôle CI | **L** |
| **A11Y-01** | **P1** | `package.json` (pas d'`axe-core`), `ux-audit.mjs` (`h1Count: 2` sur accueil, 0 lien d'évitement dans `src/`/`index.html`) | Violations WCAG AA potentielles non détectées automatiquement | Intégrer `@axe-core/playwright` sur les vues clés, n'avoir qu'un `<h1>` par vue, ajouter un skip-link | **M** |
| **UX-02** | **P2** | `ux-audit.mjs` sur `/?demo=1` (`1280×800`) : `carte seule sur la dernière ligne de la grille : article.agent-card (13 cartes sur 3 colonnes)` | Dernière ligne de la grille d'accueil bureau déséquilibrée en démo | Ajuster le nombre d'agents démo actifs (12) ou la grille responsive | **S** |
| **TEST-01** | **P2** | `scripts/run-tests.mjs:1-15`, `ci.yml` — pas de rapport de couverture ni seuils par criticité, pas de fuzz/property-based testing | Couverture réelle des branches critiques (permissions, parseurs) non mesurée | Activer `--experimental-test-coverage` avec seuils sur `server/` critique | **M** |
| **DX-03** | **P2** | Racine du dépôt : absence de `.nvmrc`/`.node-version` et de `.env.example` | Risque d'écart de version Node locale et découverte plus lente des variables d'env | Ajouter `.nvmrc` (`22.13.0`) et `.env.example` documenté sans secrets | **S** |
| **DESK-01** | **P2** | `desktop/app/package.json:4` (`0.228.1`) vs `package.json:4` (`0.286.0`) ; `desktop.yml` sans job `linux` | Confusion possible en lecture directe (même si `desktop/app/scripts/build.mjs:19` surcharge la version) | Synchroniser ou documenter, et ajouter le build `AppImage` Linux dans `desktop.yml` | **S** |

---

## Liste récapitulative des P0 et P1

### P0 (bloquant release)
**Aucun P0 identifié** dans le périmètre UX / Qualité / Tests / CI / Multiplateforme : les 2 397 tests unitaires passent, `i18n-check.mjs` est vert, `npm audit --audit-level=high --omit=dev` rapporte 0 vulnérabilité, et l'interface démo fonctionne sans erreur JS/console sur bureau et téléphone.

### P1 (à faire vite)
1. **UX-01 (Effort S — corrigé sur cette branche)** : Cibles tactiles à 32 px (< 40 px) sur `.terminal-page .terminal-agent-switcher button` en mobile (`src/mobile/mobile.css:117`).
2. **DX-01 (Effort S — corrigé sur cette branche)** : Collision de `.dist-next` lors de builds concurrents (`scripts/build-safe.mjs:10-11`).
3. **DOC-01 (Effort S — corrigé sur cette branche)** : Mention erronée de signature macOS / build Linux dans `README.md:76`.
4. **DX-02 (Effort M)** : Warning Vite sur `package.json` dans `src/demo/admin-demo.js:3` (nécessite `with { type: "json" }` côté Node ESM et uniformisation des 3 autres imports Vite).
5. **CI-01 (Effort M)** : Ajouter lint, `playwright test` (parcours démo + `auditUi`) et `npm audit` dans `.github/workflows/ci.yml`.
6. **PERF-01 (Effort M)** : Réduire le bundle principal (`1 985,47 kB` non compressé) par découpage de `src/main.jsx` et ajouter un budget CI.
7. **A11Y-01 (Effort M)** : Ajouter `@axe-core/playwright`, un lien d'évitement et garantir un seul `<h1>` par vue.
8. **CODE-01 (Effort L)** : Découper `src/main.jsx` (12 313 l.) et `server/index.js` (9 703 l.), traiter les 147 `catch {}` vides, introduire ESLint/typecheck.
9. **DS-01 (Effort L)** : Finaliser la migration des ~2 823 couleurs hexadécimales résiduelles vers `--ny-*`.
