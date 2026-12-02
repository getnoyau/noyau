# Isolation des comptes et permissions de partage

Date : 2026-11-29, décisions appliquées le 2026-11-30
Branches : `agent/isolation-comptes` (base `0.261.51`, fusionnée en `6dd8123`), puis `agent/isolation-comptes-2`
Méthode : relecture route par route de `server/index.js` et des routeurs (`skills-routes`, `notes`, `threads`, `files`, `calendar`, `todo-access`), puis tests multi-comptes sur serveur réel isolé (`server/test-support/real-server.js` : Alex admin, Sam en écriture et Kim en lecture sur Atlas, Orbit privé à Alex).

## Identités

| Appelant | Comment il s'authentifie | Profil retenu |
|---|---|---|
| Personne connectée | Jeton de connexion (`/api/auth`) | Son profil |
| Clé machine (`.data/access-token`) | Jeton maître | Profil principal, ou `x-noyau-profile` |
| Jeton d'API | `request.apiTokenId` | Profil du jeton, droits limités |
| Agent | `nya_<sessionId>.<hmac>` (`NOYAU_AGENT_TOKEN`) | Propriétaire de la session, `request.agentSessionId` posé |

Règle transversale (`63b8ebd`) : un jeton d'agent est refusé (`403 person-only`) sur les comptes des moteurs, la bascule automatique, les plugins (installation, réglages, demandes), `/api/admin`, `/api/config`, la clé SSH et l'alimentation de la machine, même si le propriétaire est administrateur.

## Qui lit, écrit, gère

Niveaux : **lecture** = voir ; **écriture** = modifier le contenu ; **gestion** = réglages, partage, projet, archive, suppression.

Codes de refus : `404` quand l'appelant ne voit pas la ressource (il n'apprend pas qu'elle existe) ; `403` quand il la voit sans avoir le droit demandé.

| Ressource | Lecture | Écriture | Gestion | Contrôle |
|---|---|---|---|---|
| Projet | Propriétaire, partagés (lecture/écriture) | Propriétaire, partagés en écriture | Propriétaire | `projectAccessLevel`, `projectVisible/Writable` |
| Épingles et ordre des fils | Par personne | Chacun pour soi, lecture suffit | — | `thread-pins.js` (`d6739c3`, `2c9b883`) |
| Régler, mettre en pause un fil | Lecture | Écriture sur l'agent (état partagé) | — | `thread-organization.js` |
| Agent (session) | Propriétaire, partage de l'agent ou du projet | Qui a l'écriture pilote l'agent (messages, arrêt, reprise) | Propriétaire seul (réglages, partage, projet, archive, suppression) | `sessionVisible/Writable/Owned` |
| Déplacer un agent de projet | — | Écriture sur le projet cible requise | Propriétaire | `PATCH/POST /api/sessions` (`2ce1145`) |
| Fichiers de projet | Lecture du projet | Écriture du projet | Écriture (suppression de dossier comprise) | routes `files` |
| Images de projet (`image-file`) | Lecture du projet, fichier sous la racine du projet ou le dossier d'un de ses agents | — | — | `projectRoots` exclut HOME, l'espace de travail et `.data` (`2ce1145`) |
| Tâches | Propriétaire, assigné, dossier/projet partagé | Écriture du dossier ou du projet | Écriture ; ouvrir à tous ou changer d'assigné : propriétaire, ou assigné qui voit déjà la tâche | `todoAccessLevel`, `assertSharingChange` (`63b8ebd`) |
| Créer une tâche ou un dossier dans un projet | — | Écriture sur le projet | — | `assertProjectWritable` (`63b8ebd`) |
| Colonnes du tableau | Chacun | Chacun | Masquer une colonne ne déplace que ses propres tâches | `moveOwnTodos` (`63b8ebd`) |
| Fichier Todo d'un compte | — | — | Administrateur seul | `PATCH /api/profiles/:id` (`63b8ebd`) |
| Notes | Auteur ; carnet de projet selon le projet | Auteur, écriture du projet | Purge définitive : auteur seul | `notes.js` (`63b8ebd`) |
| Notes vues par un agent | Carnets de projet seulement, jamais le journal privé | Idem | Pas de purge | `agentSessionId` (`63b8ebd`) |
| Rappels, automatisations, synchro de notes | Personne | Personne | Refusé aux jetons d'agent | `63b8ebd` |
| Fils inter-agents | Lecture de l'agent | Écriture sur l'agent (sinon `403`) | — | `threads.js` (`63b8ebd`) |
| Messages inter-agents (`agent-tools`) | — | Signés par un agent du compte appelant ; un jeton d'agent ne parle que pour lui | — | `agentToolCaller` (`2ce1145`) |
| Claude Design | — | Son propre appelant, dans son dossier, accès complet requis | — | `63b8ebd` |
| Modules de projet | Lecture du projet | Écriture (configuration, environnement, suppression) | Écriture | `moduleOwned` (= visible), `moduleWritable` |
| Connaissances (Drive, Notion) | Lecture du module (liste, contenu, recherche) | — | Pages Notion disponibles : écriture | `2ce1145`, `a7e676b` |
| Skills globaux, moteurs, comptes | Tous (global en lecture) | Profil principal | Profil principal | `skills-routes.js` |
| Skills d'agent ou de projet | Partage de l'agent ou du projet, y compris pour l'admin | Écriture sur l'agent ou le projet ; déplacement et duplication vérifient la cible | Corbeille : portée accessible en écriture | `2ce1145` |
| Tâches IA (workers) | Propriétaire du job ; anciens jobs = profil principal | — | — | `AiWorkers.ownedBy` (`2ce1145`) |
| Abonnements push | — | Désabonnement de ses propres entrées | — | `push-service.js` (`2ce1145`) |
| « Pas une question » | Par personne | Par personne | — | `notQuestionsFor` (`2ce1145`) |
| Alias vocaux | Par profil | Par profil (écriture sur l'agent dicté) | — | `voice-service.js` (`570e7da`) |
| Météo | Par profil (clé `weather:<id>`) | — | — | `2ce1145` |
| Ressources système | Membre : noms de processus seulement, agents externes masqués | — | Optimisation : idem | `memberResources` (`2ce1145`) |
| Décision de suivi d'agent | — | Écriture sur la session | — | `2ce1145` |
| Calendrier partagé | Partage du plugin | Écriture du partage | Propriétaire ; l'admin révoque | `adminRevokeShare` (déjà correct) |

## Agent en bac à sable (comptes non administrateurs)

`server/sandbox.js` (bwrap) monte `.data` sur un tmpfs vide. Tout script qui lisait `.data` échouait. État après la revue :

| Script | Avant | Après |
|---|---|---|
| `noyau-file.mjs` | `.data/project-files` | API avec `NOYAU_AGENT_TOKEN` (0.261.51) |
| `noyau-todo.mjs`, `noyau-board.mjs`, `noyau-file-sort.mjs`, `noyau-agent.mjs`, `claude-design-tool.mjs`, hook de suivi | `sessions.json`, `projects.json`, `profiles.json` | `agentContext` : `/api/agent/self` et `/api/projects` (`d6b3d6d`) |
| `noyau-knowledge.mjs` (et son alias historique) | `modules.json` et jetons Notion lus en clair ; hors bac à sable, listait les modules de tous les comptes | `/api/modules` et routes de connaissances, nouvelle route `GET /api/modules/:id/knowledge/search` (`a7e676b`) |
| Statusline Claude | Écriture directe | Un jeton d'agent ne rapporte que sa propre session (`d6b3d6d`) |
| `project-servers.mjs` | `.data/project-servers.json` | Inchangé : outil machine (systemd), hors périmètre d'un agent membre |
| `noyau-api-token.mjs`, builds, `publish-public.mjs`, `load-soak.mjs` | `.data` | Inchangés : outils d'administration ou de développement |

Hors bac à sable (agents d'un administrateur), `noyau-file.mjs` écrit encore directement dans `.data/project-files` : acceptable, l'administrateur a déjà accès à la machine.

## Défauts corrigés sur la branche

| Commit | Correction |
|---|---|
| `3963184`, `6cf46cd` | Service worker : coquille hors ligne limitée à `/index.html` sans identifiants, jamais `/api` ni fichiers de projet ; rafraîchie une fois par build |
| `d6b3d6d` | Contexte des agents sandboxés via l'API ; statusline limitée à la session de l'agent |
| `63b8ebd` | Jetons d'agent hors des réglages machine ; partages qui ne s'élargissent plus d'eux-mêmes (tâches, dossiers, colonnes, fichier Todo) ; fils en lecture seule ; purge des notes par l'auteur ; Claude Design confiné |
| `2ce1145` | État par personne (jobs IA, push, météo, « pas une question », ressources) ; appelants inter-agents vérifiés ; déplacement d'agent de projet ; images de projet ; skills d'agent et de projet pour l'admin |
| `a7e676b` | Connaissances via l'API, avec recherche |
| `d6739c3` | Épingles et ordre des fils par personne : celles du propriétaire restent dans la session, celles des autres dans `thread-pins.json`, indexées par agent |
| `570e7da` | Alias vocaux par profil ; les anciens vont au profil principal (créateur non enregistré) |
| `2c9b883` | `403` au lieu de `404` pour une ressource visible : agents, projets, modules, coffre, `project-setup`, calendriers, skills, connexion MCP ; `404` au lieu de `403` pour un agent ou un projet de skills invisible ; un lecteur épingle un fil par `/api/sessions/:id/thread` |
| `7438f5a` | Menu du fil : « Épingler », « Monter », « Descendre » proposés au lecteur ; cibles de 40 px au téléphone |

## Vérifié, sans changement

- Usurpation de `hooks/notify` : session vérifiée côté serveur.
- Évasion par git ou npm hors bac à sable : `host-exec-guard` encadre déjà les commandes.
- Révocation d'un partage de calendrier par l'admin : déjà gérée.
- Suppression d'un dossier de fichiers partagé : le dossier disparaît, la suppression relève de l'écriture.

## Décisions du fondateur (2026-11-30)

| # | Question | Décision | Suite |
|---|---|---|---|
| 1 | Épingles et ordre des fils partagés | Par personne ; les épingles existantes restent au propriétaire | Fait (`d6739c3`, `7438f5a`) |
| 2 | Suppression d'une tâche | L'écriture suffit | Inchangé |
| 3 | Configuration, environnement, suppression d'un module | L'écriture suffit | Inchangé |
| 4 | Alias vocaux | Par personne ; existants au créateur, sinon au profil principal | Fait (`570e7da`) ; créateur jamais enregistré, donc profil principal |
| 5 | `/api/system/activity` | Tout compte connecté réveille la machine | Inchangé |
| 6 | Titres des partages vus par l'admin | Voulu (modération) | Inchangé |
| 7 | `404` pour une ressource visible | `403` ; `404` seulement si l'appelant ne doit pas apprendre qu'elle existe | Fait (`2c9b883`) |

Aucune question ouverte.

## Tests

- Serveur réel multi-comptes : `server/isolation-routes.test.js`, `server/agent-context.test.js` (script exécuté avec `NOYAU_SANDBOX=1` et un `.data` vide).
- Unitaires ajoutés : `notes.test.js`, `threads.test.js`, `skills-routes.test.js`, `push-service.test.js`, `ai-workers.test.js`, `thread-pins.test.js`, `voice-service.test.js`.
- Codes `403`/`404` et épingle d'un lecteur sur serveur réel : `isolation-routes.test.js`.
- Interface : `e2e/thread-pins-shared.spec.mjs` (lecteur réel, bureau et téléphone, clair et sombre, audit d'ergonomie).
- Non couvert en serveur réel faute de sessions tmux actives : `PATCH /api/sessions/:id` vers un autre projet, décision de suivi, `aiCaller`, météo (réseau).
- Non vérifiable ici : rendu visuel des boîtes de dialogue natives Electron.
