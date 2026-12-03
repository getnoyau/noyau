# Audit performance, architecture, robustesse et observabilité — release 0.286.x

Date : 2026-12-03. Branche : `agent/audit-perf-arch` (depuis `origin/main` 0.286.0).
Périmètre : grille §2 (performance), §3 (architecture et robustesse), §4 (objectifs mesurables), §5 (stress), §7 (observabilité), et les points de §12, §17.3 et §21 qui touchent ces sujets.

Nature des preuves : **[mesure]** mesuré sur la machine ou sur un serveur isolé ; **[test]** prouvé par un test exécuté ; **[code]** lecture du code ; **[journal]** journal systemd du service sur 7 jours. Aucune mesure n'a été faite en redémarrant le service de production : les chiffres de production sont lus dans `/proc` et le journal.

## Synthèse

- **1 P0, corrigé** : une WebSocket qui reçoit une trame invalide faisait tomber tout le serveur, sans authentification (sonde publique `/ws/exposure-probe`). Prouvé par un test d'intégration qui échouait avant le correctif.
- **8 P1** : 5 corrigés (contre-pression terminal, battement de cœur WebSocket, écritures de `SessionStore`, reprise après fichier abîmé, arrêt propre), 3 restants d'effort M ou L : monolithes `main.jsx` et `server/index.js`, processus orphelins à l'arrêt, premier chargement en hausse de 34 % depuis perf-3.
- Le service est stable mais redémarre beaucoup (175 démarrages en 7 jours, presque tous par déploiement) et laisse des processus orphelins à chaque arrêt.
- La plus grosse dette n'est pas la vitesse brute, mais la concentration : deux fichiers de 12 313 et 9 703 lignes qui reçoivent l'essentiel des 397 commits du dernier mois.

## Notes par chapitre

| Chapitre | Note /10 | Justification courte |
| --- | --- | --- |
| §2 Performance | 6 | Serveur sobre (démarrage 2,6 s, 142 Mo, p99 de boucle ~14 ms au repos ; E/S synchrones rares, ETag/304, compression précalculée), mais premier chargement +34 % depuis perf-3 et sessions.json de 1 Mo réécrit à chaque changement. |
| §3 Architecture et robustesse | 5 | 0 cycle d'import, frontières `shared/` propres ; mais deux fichiers monolithes en croissance rapide, persistance JSON sans protection homogène, un crash non authentifié (corrigé). |
| §4 Objectifs mesurables | 4 | Scripts de mesure présents (`scripts/perf/*`) et audits précédents, mais aucun budget appliqué en CI ; `bundles.mjs` était cassé (corrigé). |
| §5 Stress | 4 | `scripts/perf/server.mjs` simule N agents ; pas de test d'endurance, ni de client lent, ni de disque plein avant cet audit. |
| §7 Observabilité | 3 | Logs `console` non structurés, pas d'identifiant de requête, pas de métrique de boucle d'événements ni de point de santé ; bruit important dans le journal. |

## Mesures

### Service en production (lecture seule, `/proc` et journal)

| Mesure | Valeur |
| --- | --- |
| RSS du processus Node / pic (VmHWM) | 341 Mo / 712 Mo, plus 127 Mo en swap |
| cgroup de l'unité (agents compris) : courant / pic | 2,75 Go / 6,6 Go |
| Threads / descripteurs ouverts | 24 / 41 |
| CPU des 4 premières minutes après démarrage | 30,8 % en moyenne (75 s de CPU) |
| Machine | 15,7 Go RAM (5,7 Go dispo), 13 Go de swap utilisés, disque 91 %, charge ~10 |
| `sessions.json` | 983 278 octets pour 85 entrées, dont 745 Ko de `conversationHistory` (250 Ko pour un seul agent) |
| Coût d'une écriture de `sessions.json` | `JSON.stringify` indenté 15-27 ms, compact 19 ms, parse 6 ms |

### Journal sur 7 jours (7 412 lignes)

| Événement | Nombre |
| --- | --- |
| Démarrages / arrêts du service | 175 / 163 |
| « unclean termination » | 162 |
| `llama-server` et `tmux: client` restés vivants après l'arrêt (`KillMode=process`) | 64 et 109 |
| « Tri to-do impossible : timeout » | 234 |
| « Sauvegarde quotidienne de certaines mémoires impossible » | 225 |
| « Agent introuvable » journalisé avec pile complète et liste de tous les agents | 237 (corrigé) |
| Erreurs Obsidian ou NAS | 107 |
| `[conversation lente]` | 40 |
| Lignes `crontab … LIST` (hors Noyau : un `crontab -l` externe) | 1 978 |

### Serveur isolé et bundle

Serveur lancé avec `startIsolatedNoyau` (ports 5350-5361), build de cette branche, machine chargée (charge ~10). Retard de boucle mesuré par `monitorEventLoopDelay` (résolution 10 ms, donc p50 plancher ≈ 10 ms), chargé avec `NODE_OPTIONS=--import`.

| Mesure | 0 session | 1 000 sessions dans `sessions.json` (20 messages chacune, 9,0 Mo) |
| --- | --- | --- |
| Lancement jusqu'à la première réponse | 2,6 s | 3,7 s |
| RSS à la première réponse / après 30 s | 154 / 142 Mo | 185 / 176 Mo |
| Tas JS utilisé | 31-35 Mo | 42-50 Mo |
| Retard de boucle, p99 / max, 5 premières secondes | 22,9 / 41 ms | 54 / 118 ms |
| Retard de boucle, p99 en régime établi | 13-14 ms | 13-35 ms |
| Arrêt sur SIGTERM (avec `flushAllStores`) | 37 ms | 81 ms |

`node scripts/perf/server.mjs 20 30` (20 faux agents qui écrivent une ligne par seconde, fenêtre de 30 s) :

| Mesure | Valeur |
| --- | --- |
| `GET /api/sessions` médiane / p95 | 8,5 / 210 ms (26 Ko) |
| CPU Node sans client / avec un client connecté | 9,2 % / 5,9 % d'un cœur |
| CPU tmux | 0,5-0,6 % |

Bundle (`npm run build -- --manifest` puis `node scripts/perf/bundles.mjs`, réparé par PA-12) :

| Mesure | perf-3 (après lazy-loading) | Aujourd'hui (0.286.0) | Écart |
| --- | --- | --- | --- |
| JS + CSS initial | 2 098 304 o | 2 747 796 o | +31 % |
| JS + CSS initial gzip | 551 358 o | 741 330 o | +34 % |
| JS initial (`index`) | 1 412 378 o | 1 985 471 o | +40 % |
| CSS initial | 685 926 o | 762 325 o | +11 % |
| Tous les fichiers (234) | — | 15,0 Mo (5,1 Mo gzip) | — |

Plus gros morceaux différés : pptx-preview 1 444 Ko, cynefin 688 Ko, mermaid 664 Ko, note-rich-editor 596 Ko.

Lecture : le serveur démarre vite et reste sobre ; les pics de boucle viennent du démarrage (parse et restauration). Le vrai recul de la release est côté client : le premier chargement a repris un tiers de ce que perf-3 avait gagné.

### Architecture (script d'analyse des imports, 656 fichiers)

| Mesure | Valeur |
| --- | --- |
| Cycles d'import | 0 |
| Imports entre dossiers | server→shared 47, src→shared 73, src→server 1 |
| `src/main.jsx` | 12 313 lignes, 134 imports, 85 composants (TodosView 2 096 lignes, LoadedTerminalView 1 559) |
| Croissance de `src/main.jsx` | 3 932 (sept.) → 7 735 (oct.) → 11 457 (nov.) → 12 313 lignes |
| `server/index.js` | 9 703 lignes, 251 imports, 432 routes, 187 fonctions ; 2 071 (sept.) → 3 704 (oct.) → 4 938 (nov.) |
| `src/styles.css` | 6 213 lignes |
| Total | server 82 865 lignes, src 70 570 lignes ; 397 commits depuis le 1er novembre |

## Constats

### Vérification sur `origin/main` 0.288.1

- **PA-09 corrigé** : `SessionsStore` migre les historiques dans des fichiers séparés et les lit à la demande ; `server/conversation-history.test.js` couvre migration, écritures et restauration.
- **PA-10 corrigé pour les fichiers cités** : `server/json-file.js` fournit l'écriture atomique et distingue l'absence d'un JSON corrompu ; les services de pins, organisation, voix et workers l'utilisent. Le calendrier a été extrait du cœur.
- **PA-12 et PA-13 toujours corrigés** : les tests du manifeste et des erreurs HTTP passent.
- **PA-14 corrigé** : `src/views/terminal-view.jsx` utilise un backoff exponentiel avec jitter (`src/reconnect-backoff.test.js`).
- **PA-16 corrigé pour les tâches surveillées** : `BackgroundTasks` applique un backoff et expose leur état à l'administration.
- **PA-17 partiellement corrigé** : identifiants de requête, santé et erreurs client sont en place. Les erreurs HTTP et client sont journalisées en JSON avec leur identifiant ; les échecs et reprises de tâches de fond sont également structurés et leurs messages expurgés. Les événements critiques de démarrage, d’isolation, de rejet de host, de WebSocket et de crash sont aussi structurés. Les événements du cycle de vie des agents (restauration, veille, droits et fin de tour) sont structurés. Les autres appels `console` restent à structurer progressivement.
- **PA-18 corrigé pour la fumée CI** : le budget initial et une mesure courte avec deux agents sur un serveur isolé sont exécutés en CI ; un test d'endurance nocturne de 30 min avec cinq agents tourne chaque nuit. **PA-15 partiellement corrigé** : les clients reçoivent les changements par WebSocket, mais le serveur compare encore les états toutes les 5 s par profil ; le découpage PA-07 est exclu de ce chantier.
- **CODE-01 corrigé** : la purge des historiques de moteurs et l'effacement des transcriptions ne masquent plus les erreurs d'accès ou de suppression ; une absence de fichier reste normale. Les autres captures silencieuses de `server/` qui masquaient de vraies erreurs (tâches de fond, écritures de persistance, `chmod 0600`, retour arrière de rotation de clé, redémarrages tmux) passent par `swallow()` de `server/observability.js` : une ligne JSON masquée, sans bruit pour `ENOENT` ni pour une session tmux disparue (`TMUX_GONE`), et une seule ligne par heure pour une tâche de fond qui échoue à chaque tour. Restent silencieuses les absences normales, les sondes, les nettoyages après une erreur relancée et les files d'écriture dont l'appelant reçoit déjà l'erreur.

| ID | Grav. | Preuve | Impact | Correctif | Effort | État |
| --- | --- | --- | --- | --- | --- | --- |
| PA-01 | P0 | `server/exposure-routes.js:32`, `server/index.js:9207`, `:9309` (avant : aucun écouteur `error`) ; **[test]** `server/websocket-errors.integration.test.js` échouait en `ECONNREFUSED` | Une trame WebSocket invalide (opcode réservé, message trop gros) lève une exception non gérée : tout Noyau s'arrête. Sur `/ws/exposure-probe`, aucune authentification n'est nécessaire. | `guardSocket()` (`server/websocket-guards.js`) sur les sockets terminal, voix et sonde | S | **Corrigé** |
| PA-02 | P1 | `server/index.js:9338` (avant : `websocket.send` à chaque `onData`) | Un client lent (téléphone en 4G) laisse la file d'envoi grossir sans limite pendant une sortie volumineuse : mémoire du serveur en hausse, risque d'OOM. | `pumpTerminalOutput()` : `pause()` du pty au-dessus de 1 Mo en attente, `resume()` sous 256 Ko | S | **Corrigé** |
| PA-03 | P1 | `server/index.js:9202-9203` (avant : pas de ping sur terminal ni voix) | Un client disparu sans fermer (veille, coupure réseau) garde son pty et son client tmux jusqu'au délai TCP (minutes à heures). | `startHeartbeat()` : ping toutes les 30 s, `terminate()` d'une socket qui a déjà répondu puis se tait | S | **Corrigé** |
| PA-04 | P1 | `server/session-store.js` `persist()` ; 19 modules l'utilisent | Chaque `set` réécrivait tout le fichier (1 Mo pour `sessions.json`, ~20 ms de CPU bloquant) ; une rafale de N changements faisait N écritures, sans fsync. | Écritures regroupées (au plus une en cours et une en attente), `datasync` avant le rename ; **[test]** 50 `set` → ≤ 2 écritures | S | **Corrigé** |
| PA-05 | P1 | `server/session-store.js` `load()` levait sur JSON abîmé | Un fichier tronqué (coupure, disque plein : le disque est à 91 %) empêchait le démarrage du serveur. | Copie `.prev` gardée au plus toutes les 10 min ; sur `SyntaxError`, fichier mis de côté en `.corrupt-<ts>` et `.prev` rechargée ; **[test]** | S | **Corrigé** |
| PA-06 | P1 | `server/index.js:999` (avant : `process.exit(0)` immédiat sur SIGTERM) | Avec 175 redémarrages par semaine, toute écriture en file au moment de l'arrêt était perdue. | `flushAllStores(3000)` avant de sortir ; **[test]** | S | **Corrigé** |
| PA-07 | P1 | `src/main.jsx` 12 313 lignes, `server/index.js` 9 703 lignes (voir mesures) | Conflits de fusion entre agents, revue difficile, bundle d'entrée qui grossit, tests de composants impossibles sans monter toute l'app. | Découpage progressif : voir architecture cible, étapes 1 à 3 | L | Restant |
| PA-08 | P1 | `noyau.service` : `KillMode=process` ; **[journal]** 64 `llama-server` et 109 clients tmux survivants | Chaque redémarrage laisse des processus (mémoire, VRAM pour llama) ; 162 arrêts « unclean ». `reapOrphans()` rattrape une partie au démarrage suivant. | Les agents tmux doivent survivre (voulu) ; mettre `llama-server` dans sa propre unité ou le tuer explicitement à l'arrêt (`localLlm.stop()` attend la sortie) | M | Restant |
| PA-09 | P2 | `server/fresh-start.js:51`, `server/index.js:7496`, lu par `server/agent-conversation.js:103` | 75 % de `sessions.json` est de l'historique de conversation, réécrit à chaque changement de n'importe quelle session. | Un fichier d'historique par session, chargé à la demande | M | Restant |
| PA-10 | P2 | Écritures non atomiques : `server/thread-pins.js:35`, `thread-organization.js:29`, `calendar-service.js:146`, `voice-service.js:114`, `ai-workers.js:62-63` | Une coupure pendant l'écriture laisse un fichier tronqué ; plusieurs lectures font `.catch(() => default)` et écrasent ensuite silencieusement les données. | Un utilitaire `writeJsonAtomic` + lecture qui distingue ENOENT d'un JSON abîmé ; modèle : `todo-service` | M | Restant |
| PA-11 | P1 | **[mesure]** JS + CSS initial 741 Ko gzip contre 551 Ko dans `docs/audits/perf-3.md` (+34 %) ; JS `index` 1 985 Ko contre 1 412 Ko ; CSS xterm importé statiquement dans `src/main.jsx` | Premier affichage plus lent sur téléphone ; régression non détectée faute de budget. | Budget de taille en CI (`scripts/perf/bundles.mjs`), chargement différé des vues lourdes | M | Restant |
| PA-12 | P2 | `scripts/ui-manifest.mjs:28` refusait `.vite/manifest.json` | `npm run build -- --manifest` échouait, donc `scripts/perf/bundles.mjs` aussi. | `.vite/` ignoré par le manifeste UI ; **[test]** `scripts/ui-manifest.test.mjs` | S | **Corrigé** |
| PA-13 | P2 | `server/http-error.js:8` ne lisait que `statusCode` ; `server/agent-tools.js:150` sans statut | 237 refus normaux journalisés comme pannes, avec pile et liste de tous les agents (bruit, journal qui grossit). | `status` accepté, message tronqué à 200 caractères, 404 explicite ; **[test]** | S | **Corrigé** |
| PA-14 | P2 | `src/main.jsx:9355-9440` | Reconnexion du terminal à délai fixe (1 s ou 300 ms), sans backoff ni jitter : après un redémarrage, tous les onglets reviennent en même temps. | Backoff exponentiel plafonné avec jitter | S | Restant |
| PA-15 | P2 | Client : `/api/sessions` interrogé toutes les 5 s ; ~80 `setInterval` côté client, ~50 côté serveur | Charge et batterie sur mobile ; l'ETag/304 limite déjà le coût réseau. | WebSocket authentifiée par profil, repli client à 5 s hors connexion et vérification à 60 s connecté. Le serveur compare encore les états toutes les 5 s, une fois par profil indépendamment du nombre d’onglets. | L | Partiel : bus serveur véritablement événementiel restant |
| PA-16 | P2 | **[journal]** 234 « Tri to-do impossible : timeout », 225 échecs de sauvegarde des mémoires | Tâches de fond qui échouent en boucle, sans alerte visible. | Backoff et état visible dans les réglages, au lieu d'une ligne de journal par essai | S-M | Restant |
| PA-17 | P2 | Observabilité : `console.*` partout ; `unhandledRejection` journalisé (`server/index.js:9299`) mais pas d'`uncaughtException` ; ErrorBoundary client (`src/main.jsx:10757`, `:12271`) sans remontée | Diagnostic d'un incident par lecture de texte libre ; une erreur client reste invisible côté serveur. | Logs JSON avec identifiant de requête, mesure du retard de boucle exposée sur une route admin, remontée des erreurs client | M | Restant |
| PA-18 | P2 | Pas de budget de performance ni de test de stress en CI | Les régressions (PA-11) ne sont vues qu'à l'audit suivant. | Job CI : `bundles.mjs` avec seuil, `server.mjs` court sur serveur isolé | M | Restant |

## Liste P0 et P1

| ID | Gravité | État |
| --- | --- | --- |
| PA-01 Crash par trame WebSocket invalide (non authentifié) | P0 | Corrigé, test d'intégration |
| PA-02 Pas de contre-pression sur la sortie du terminal | P1 | Corrigé, test unitaire |
| PA-03 Pas de battement de cœur sur terminal et voix | P1 | Corrigé, test unitaire |
| PA-04 `SessionStore` réécrit tout à chaque changement | P1 | Corrigé, test unitaire |
| PA-05 JSON abîmé : le serveur ne démarre plus | P1 | Corrigé, test unitaire |
| PA-06 SIGTERM perd les écritures en file | P1 | Corrigé, test unitaire |
| PA-07 Monolithes `main.jsx` et `server/index.js` | P1 | Restant (L) |
| PA-08 Processus orphelins à chaque arrêt | P1 | Restant (M) |
| PA-11 Premier chargement +34 % depuis perf-3, sans budget CI | P1 | Restant (M) |

## Objectifs mesurables proposés (§4)

| Objectif | Cible | Comment le mesurer |
| --- | --- | --- |
| JS d'entrée (gzip) | ≤ 450 Ko, échec CI au-delà de +5 % | `npm run build -- --manifest && node scripts/perf/bundles.mjs` |
| Démarrage serveur à vide | ≤ 3 s jusqu'à la première réponse | script de mesure sur serveur isolé (voir ci-dessus) |
| Retard de boucle d'événements | p99 ≤ 50 ms au repos, ≤ 200 ms sous 20 agents actifs | `monitorEventLoopDelay`, à exposer sur une route admin |
| RSS du serveur Node | ≤ 400 Mo en régime normal | `/proc/<pid>/status` |
| Écriture de `sessions.json` | ≤ 5 ms après PA-09 | micro-mesure `stringify` |
| Perte de données à l'arrêt | 0 écriture perdue | test `flushAllStores` |
| Socket terminal lente | mémoire en attente ≤ 1 Mo par client | test `pumpTerminalOutput` |

## Architecture cible par étapes

Principe : pas de grand refactoring. Chaque étape est livrable seule, garde le comportement, et commence par des tests de caractérisation sur la zone déplacée.

1. **Routeurs serveur par domaine** (S par domaine, environ 15 domaines). Le modèle existe déjà : `exposure-routes.js`, `skills-routes.js`, `engine-account-routes.js`. Sortir de `server/index.js` les routes restantes par domaine (sessions, projets, fichiers, git, voix…), chacune avec ses dépendances injectées. Objectif : `index.js` sous 3 000 lignes, réduit au câblage.
2. **Vues client en modules chargés à la demande** (M). Sortir de `main.jsx` les vues les plus grosses (TodosView, LoadedTerminalView, réglages) dans `src/views/*`, en `lazy()` ; le CSS xterm part avec la vue terminal. Effet attendu : bundle d'entrée sous le budget (PA-11) et composants testables seuls.
3. **Couche de persistance unique** (M). `SessionStore` devient la seule façon d'écrire du JSON (atomique, regroupée, `.prev`, reprise) ; les écritures directes (PA-10) migrent dessus ; l'historique des conversations sort de `sessions.json` (PA-09).
4. **Bus d'événements serveur → client** (L). Les changements de sessions, tâches et notes partent sur une WebSocket authentifiée ; l'interrogation toutes les 5 s devient un secours (PA-15).
5. **Observabilité de base** (M). Logger JSON léger avec identifiant de requête, route admin `/api/health` (uptime, retard de boucle, RSS, file d'écriture), remontée des erreurs client (PA-17).
6. **Garde-fous CI** (M). Budget de bundle, mesure serveur courte, test d'endurance planifié la nuit (PA-18).

## Correctifs livrés sur la branche

| Fichier | Changement | Test |
| --- | --- | --- |
| `server/websocket-guards.js` (nouveau) | `guardSocket`, `pumpTerminalOutput`, `startHeartbeat` | `server/websocket-guards.test.js`, `server/websocket-errors.integration.test.js` |
| `server/index.js`, `server/exposure-routes.js` | Protections branchées sur terminal, voix, sonde ; arrêt propre | idem, `server/session-store.test.js` |
| `server/session-store.js` | Regroupement, fsync, `.prev`, reprise, `flushAllStores` | `server/session-store.test.js` |
| `server/http-error.js`, `server/agent-tools.js` | `status` reconnu, message de refus tronqué, 404 explicite | `server/http-error.test.js` |
| `scripts/ui-manifest.mjs` | `.vite/` ignoré | `scripts/ui-manifest.test.mjs` |

Aucun changement visible dans l'interface : pas de passage ui-audit nécessaire.
