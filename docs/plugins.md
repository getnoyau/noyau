# Plugins Noyau : conception

Statut : proposition, à valider par Noyau avant le gros du code. Branche `agent/plugins`.

But : faire de Noyau « l'Open WebUI des agents ». Un plugin étend d'abord ce qui tourne autour des agents (outils, fournisseurs, cycle de vie, fil, composeur), puis le reste (notes, tâches, accueil). Courses, Budget et Calendrier deviennent des plugins livrés avec Noyau pour prouver le format, sans en être la vitrine.

Référence étudiée : Paseo (Apache-2.0), pour la conception seulement ; aucun code repris. Voir « Ce qu'on reprend de Paseo ».

## Principes

| Principe | Conséquence |
|---|---|
| Le serveur est la source de vérité | Un plugin s'installe une fois sur le serveur et apparaît sur tous les clients (web, bureau, iPhone, Android) sans mise à jour d'app. |
| Interface déclarative d'abord | Les points d'extension d'interface sont décrits en données (manifest + réponses JSON), rendus par Noyau avec ses composants et ses jetons de thème. Le code d'interface d'un plugin tiers ne s'exécute jamais dans la page de Noyau. |
| Isolation par défaut | Le code serveur d'un plugin tiers tourne dans un processus Node séparé, sans accès au disque hors de son dossier, sans lancer de processus, avec une API limitée par ses permissions. |
| Admin seul installe | Installer, mettre à jour, accorder des permissions : réservé aux administrateurs. Un admin choisit si un plugin est proposé aux membres. |
| Rien ne se perd | Désinstaller retire le code ; les données vont à la corbeille 30 jours, sauf demande explicite de suppression. |
| Distinct des « modules projet » | `.noyau/modules` (unités systemd, tableaux de bord par projet) reste tel quel. Le mot « module » de Réglages > Modules disparaît au profit de « plugins ». |

## Types de plugins

| Type | Origine | Exécution serveur | Interface | Confiance |
|---|---|---|---|---|
| Intégré | Dossier `plugins/` du dépôt Noyau, livré avec chaque version | Dans le processus Noyau (code relu comme le reste) | Composants React du bundle | Vérifié |
| Communautaire vérifié | Registre officiel, somme de contrôle et signature valides | Processus isolé | Déclarative + vue en iframe isolée | Vérifié par le registre |
| Non vérifié | Git, archive, dossier local, ou registre sans signature valide | Processus isolé | Déclarative + vue en iframe isolée | Avertissement rouge à l'installation et dans la liste |

Seuls les plugins intégrés ont du code client dans l'application. C'est ce qui permet à Courses, Budget et Calendrier de garder leurs écrans actuels.

## Manifest `noyau-plugin.json`

```json
{
  "$schema": "https://noyau.dev/schemas/noyau-plugin-1.json",
  "manifestVersion": 1,
  "id": "atlas-standup",
  "name": "Stand-up Atlas",
  "version": "1.2.0",
  "description": "Résume chaque matin l'activité des fils d'un projet.",
  "author": { "name": "Alex Martin", "url": "https://example.org" },
  "license": "MIT",
  "homepage": "https://example.org/atlas-standup",
  "icon": "icon.svg",
  "noyau": ">=0.240.0 <1.0.0",
  "availability": "members",
  "permissions": ["threads:read", "notes:write", "network:api.example.org"],
  "server": "server/index.mjs",
  "contributes": {
    "tools": [{ "name": "standup_today", "description": "Résumé du jour", "inputSchema": { "type": "object", "properties": { "project": { "type": "string" } } } }],
    "views": [{ "id": "board", "title": "Stand-up", "icon": "calendar", "nav": "sidebar", "kind": "blocks" }],
    "widgets": [{ "id": "today", "title": "Stand-up du jour", "size": "medium" }],
    "commands": [{ "id": "run-now", "title": "Lancer le stand-up maintenant" }],
    "slashCommands": [{ "name": "standup", "description": "Insère le résumé du jour" }],
    "automations": { "actions": [{ "id": "post-summary", "title": "Publier le résumé" }], "triggers": [] },
    "settings": [{ "key": "hour", "type": "time", "label": "Heure", "default": "09:00" }, { "key": "apiKey", "type": "secret", "label": "Clé API" }],
    "agents": { "hooks": ["agent.open.before", "agent.turn.after"], "mcpServers": [], "providers": [] },
    "themes": []
  }
}
```

| Champ | Règle |
|---|---|
| `id` | `^[a-z0-9][a-z0-9-]{1,40}$`, unique ; préfixe `noyau-` réservé aux plugins intégrés. |
| `version` | SemVer. Une version publiée est immuable. |
| `noyau` | Plage SemVer de compatibilité ; hors plage = installation refusée, plugin installé désactivé après mise à jour de Noyau avec un message. |
| `license` | Identifiant SPDX obligatoire. Le registre n'accepte que des licences OSI. |
| `availability` | `admins` (défaut) ou `members`. L'admin peut toujours restreindre. |
| `permissions` | Liste fermée (ci-dessous). Toute permission non déclarée est refusée à l'exécution. |
| `server` | Facultatif. Module ESM exécuté dans le processus isolé. |
| `contributes` | Points d'extension, tous facultatifs. Un plugin sans `server` peut quand même apporter des thèmes, des fournisseurs déclaratifs ou des widgets statiques. |

Validation : un seul validateur (`shared/plugin-manifest.js`) utilisé par le serveur, le SDK et la CI du registre.

## Points d'extension

Priorité produit : agents d'abord.

| Lot | Point d'extension | Déclaration | Rendu / effet |
|---|---|---|---|
| A | Outils MCP | `contributes.tools` + gestionnaire `tool(name, args, ctx)` | Exposés dans `/api/mcp` sous `<id>__<outil>`, donc aux agents et aux clients MCP externes, avec le périmètre du jeton. |
| A | Serveurs MCP pour les agents | `contributes.agents.mcpServers` (commande ou URL) | Ajoutés à la config MCP des agents lancés, si l'admin l'accorde (`agents:configure`). |
| A | Cycle de vie des agents | `contributes.agents.hooks`, noms `sujet.opération.before/after` | Voir « Crochets d'agents ». |
| A | Fournisseurs (moteurs) | `contributes.agents.providers` : même schéma que `server/engine-registry.js` | Ajoute un moteur lançable dans tmux (binaire, arguments gabarit, modèles). Jamais de shell, binaire résolu dans les dossiers déclarés. |
| A | Éléments de fil | `contributes.threadItems` | Cartes déclaratives insérées dans le fil (résultat d'outil enrichi, rapport). |
| A | Commandes slash | `contributes.slashCommands` | Dans le composeur ; le plugin renvoie un texte à insérer ou une action. |
| A | Pastilles du composeur, sources de pièces jointes | `contributes.composer` | Pastille ou menu « Joindre depuis… » ; le plugin renvoie des fichiers ou des liens. |
| B | Routes API | `server` | `/api/plugins/<id>/*`, relayées au processus isolé avec le contexte (profil, rôle, permissions), jamais les cookies ni les jetons. |
| B | Vues | `contributes.views` : `kind: "blocks"` ou `"frame"` | Onglet de la barre latérale / du dock. `blocks` : JSON rendu par Noyau. `frame` : iframe `sandbox="allow-scripts allow-forms"` sans même origine, CSP stricte, pont `postMessage` limité. |
| B | Widgets d'accueil | `contributes.widgets` | Blocs déclaratifs sur l'Accueil (bureau et téléphone). |
| B | Panneaux latéraux | `contributes.panels` | Panneau à côté d'un fil, d'une note ou d'un projet, en blocs. |
| B | Commandes | `contributes.commands` | Palette de commandes (Ctrl K). |
| B | Automatisations | `contributes.automations` | Nouvelles actions et nouveaux déclencheurs dans le moteur existant (`server/automations.js`). |
| B | Réglages | `contributes.settings` | Formulaire généré dans Administration > Plugins ; les `secret` sont scellés par le coffre (`server/vault.js`), jamais renvoyés au client. |
| C | Thèmes | `contributes.themes` | Fichiers de jetons `--ny-*` uniquement (pas de sélecteurs libres), validés. |
| C | Notifications | permission `notifications` | Passent par le centre de notifications et Web Push existants. |

### Crochets d'agents

Contrat unique, repris de Paseo : un crochet `before` reçoit la demande et renvoie une demande complète de remplacement, ou rien pour la garder. Pas de fusion profonde. Ordre : id du plugin, puis ordre d'enregistrement.

| Crochet | Attend ? | Peut modifier | Permission |
|---|---|---|---|
| `agent.create.before` | oui, 5 s | nom, consigne initiale, métadonnées (préfixées par l'id du plugin) | `agents:configure` |
| `agent.open.before` | oui, 5 s | env de lancement (cumulé entre plugins), consigne système ajoutée, serveurs MCP, outils du plugin. Rejoué à chaque lancement et reprise, donc rien à mémoriser. | `agents:configure` |
| `agent.turn.after` | non | rien ; peut appeler `threads.send` (relance) | `threads:send` |
| `agent.permission.before` | oui, 5 s | répondre à une demande d'autorisation de l'agent | `agents:approve` (rouge) |
| `agent.close.after`, `thread.archive.after` | non | rien | `threads:read` |

Garde-fous absents de Paseo :
- Relance depuis `agent.turn.after` : au plus 3 relances automatiques par fil et par heure et par plugin, puis blocage et notification. Évite la boucle infinie.
- Pas de `wrap` (préfixe de commande) ni de crochet `command.run.before` pour les plugins tiers : ce serait exécuter du code arbitraire sur la machine. Réservé aux intégrés.
- Délai dépassé ou crochet en erreur : `before` laisse la demande intacte (le lancement de l'agent n'échoue jamais à cause d'un plugin) et le plugin est marqué en erreur dans le gestionnaire.

Blocs déclaratifs (v1) : `heading`, `text` (Markdown sûr), `stat`, `list`, `table`, `form`, `actions`, `chart`, `empty`. Une action renvoie au plugin (`action(id, payload, ctx)`), qui répond par de nouveaux blocs. Même rendu sur web et apps.

## Permissions

| Permission | Accorde |
|---|---|
| (toujours) | Son stockage, ses réglages, ses secrets, ses routes. |
| `notes:read` / `notes:write` | Notes visibles par le profil appelant. |
| `todos:read` / `todos:write` | Tâches. |
| `calendar:read` | Agenda. |
| `threads:read` / `threads:send` | Lire les fils / leur envoyer un message ou une relance. |
| `projects:read` | Liste et fiches des projets. |
| `agents:configure` | Ajouter env, consigne ou serveurs MCP au lancement des agents. |
| `agents:approve` | Répondre aux demandes d'autorisation des agents (signalé en rouge). |
| `providers` | Déclarer des moteurs. |
| `network:<hôte>` | Requêtes sortantes vers cet hôte, via le relais du serveur. `network:*` signalé en rouge. |
| `notifications` | Notifier l'utilisateur. |
| `schedules` | Tâches de fond `contributes.schedules` (`{ id, every: "15m".."7d" }`), lancées par Noyau une à la fois, sans compte : seul `ctx.sharedStorage` sert. Délai 10 min. `ctx.schedules.run(id)` lance tout de suite une tâche déclarée (file d’attente), jamais deux fois en même temps. |
| `devices` (rouge) | Associer des appareils par jeton révocable (`/api/plugins/<id>/devices`). Le jeton n'ouvre sans session que les routes de `contributes.devices.routes`, sur `/api/plugins/<id>/device/<route>`, au nom du compte qui l'a associé. Le plugin ne voit jamais le jeton : `ctx.device = { id, profileId, label }`. |
| `media:thumbnail` | `ctx.media.thumbnail(url, { size, quality })` : vignette WebP carrée (16 à 512 px, 256 Ko au plus) d'une image d'un hôte `network:` (8 Mo au plus en entrée). |
| `media:video` | Risque moyen. `ctx.media.video(url)` : `{ title, description, transcript, thumbnail }` d'une vidéo publique, lue par yt-dlp (liste d'arguments, `--ignore-config`, sans cookies, `--skip-download`, 45 s). L'adresse doit être sur YouTube, TikTok ou Instagram **et** dans les hôtes `network:` du plugin. Sans yt-dlp : erreur 503 `video-unavailable`. 20 vidéos par 10 min. |
| `web:read` | Risque moyen. `ctx.web.read(url)` : `{ status, url, contentType, text }` de n'importe quelle page HTTPS publique (texte, 2 Mo au plus). En-têtes fixés par Noyau, robots.txt respecté, adresse privée refusée après DNS à chaque saut, 5 redirections au plus. 60 pages par minute. |
| `web:capture` | Risque élevé. `ctx.web.capture(url, { responses: ["https://api.exemple.fr/**/products"], html })` : la page s'ouvre dans un Chromium jetable (aucun cookie ni cache partagé) ; chaque requête, sous-ressources et redirections comprises, passe par Noyau : hôte `network:` du plugin et adresse publique, sinon bloquée. Renvoie les réponses texte qui correspondent aux motifs (`*` dans un segment, `**` au travers), 5 Mo au plus, 45 s, une capture à la fois sur l'instance. Le plugin n'envoie aucun script. |
| `ai:complete` | Risque critique. `ctx.ai.complete({ system, prompt, json, maxTokens })` : `{ text }`, ou `{ json }` vérifié si `json: true`. Imputé au compte qui déclenche l'appel ; une tâche de fond passe sur l'administrateur principal. 60 000 caractères en entrée, 4 000 jetons en sortie, 90 s ; 30 appels par compte et 10 min (5 en tâche de fond). Ni outil, ni fil, ni mémoire d'agent. Le journal d'audit garde tailles et durée, jamais le texte. Un interrupteur de la fiche du plugin coupe l'IA sans le désinstaller (`PATCH /api/plugins/:id { ai: false }`). |

Règles :
- Affichées en français clair avant l'installation ; l'admin coche « J'accepte ».
- Une mise à jour qui ajoute une permission reste en attente jusqu'à nouvelle acceptation ; l'ancienne version continue de tourner.
- Chaque appel de l'API hôte vérifie la permission et le profil appelant. Un plugin agit toujours au nom d'un profil, jamais en super-utilisateur.

## Exécution isolée

- Un processus par plugin tiers actif (`server/plugin-runtime.js`, hôte `server/plugin-host.mjs`) : `node <drapeau> --allow-fs-read=<dossier du code>/* --allow-fs-read=<hôte>`. Le drapeau dépend de la version de Node détectée au lancement : `--experimental-permission` en Node 20 (production), `--permission` en Node 22 et plus. Pas d'écriture disque, pas de `--allow-child-process`, pas de `--allow-worker`.
- Environnement vide (`env: {}`), dossier courant = dossier du code, mémoire limitée (`--max-old-space-size`), arrêt après 10 min sans appel, relance avec attente croissante après plantage, coupure après 5 plantages (les admins sont prévenus).
- Dialogue JSON par lignes sur stdin/stdout. L'hôte garde pour chaque appel le compte appelant : le plugin ne peut pas choisir le compte dont il lit les données.
- Données : `ctx.storage` passe par le serveur, rangé dans `.data/plugins/data/<id>/<compte>/storage.json` (1 Mo par compte). Secrets chiffrés avec `.data/plugins/secret.key`, jamais renvoyés au navigateur.
- Réseau : le modèle de permissions de Node 20 ne bloque pas les sockets ; l'hôte verrouille `net`, `tls`, `http(s)`, `dgram` et `fetch` avant de charger le plugin (`ERR_PLUGIN_NETWORK`). `ctx.fetch` passe par le relais du serveur : https seulement, hôte couvert par une permission `network:*`, adresses privées refusées sauf hôte accordé nommément, en-têtes sensibles retirés, 15 s, 5 Mo. Une seule résolution DNS par saut, adresse épinglée au socket (`pinnedHttpsRequest` de `server/public-url-fetch.js`, pas de fenêtre de *DNS rebinding*) ; redirections suivies au plus 5 fois, chaque saut revérifié (https, permission, adresse privée), `Authorization`/`Cookie` retirés quand l'origine change. Un plugin qui contournerait le verrou (code natif) reste possible en théorie : d'où l'avertissement « Non vérifié ».
- Délais : 10 s par requête de route, 60 s par outil MCP, 5 s par crochet d'agent.
- `ctx.noyau` : appel en boucle locale avec un jeton `npt_` signé HMAC (clé en mémoire, 60 s) qui porte le plugin, le compte de l'appel lié par le serveur, la méthode et la route. Jamais le jeton maître ni `X-Noyau-Profile` (ignoré pour ce jeton). Liste blanche stricte (`server/plugin-api-token.js`) limitée aux routes de `ctx.noyau` : administration, jetons, plugins, automatisations, coffre, clés SSH et configuration serveur restent hors d'atteinte. Le jeton est refusé si le plugin n'est plus installé ou disponible pour ce compte.
- Propriété des données (contrôle U2) : chaque appel au plugin porte le compte appelant. Un plugin activé par un membre ne lit et n'écrit que les données de ce membre (`data/<id>/<profileId>/`, API hôte filtrée par profil). Les crochets `agent.*` ne s'appliquent qu'aux agents que ce compte possède ou est autorisé à piloter.
- Plugins intégrés : chargés dans le processus Noyau via `register(host)`, avec la même API hôte, pour que le format soit le même.

## Données

| Quoi | Où |
|---|---|
| Code installé | `.data/plugins/installed/<id>/<version>/` (lecture seule pour le plugin) |
| État (actif, version, permissions accordées, disponibilité) | `.data/plugins/state.json` |
| Données d'un plugin | `.data/plugins/data/<id>/<profileId>/` (clé-valeur JSON + fichiers) |
| Secrets | scellés dans l'état, ouverts seulement côté serveur |
| Corbeille | `.data/plugins/trash/<id>-<date>/`, purge à 30 jours |

Plugins intégrés : ils gardent leurs fichiers actuels (`groceries.json`, `finance.json`, `calendar-subscriptions.json`, dossiers de profils). Le manifest déclare ces chemins comme données héritées ; rien n'est déplacé, donc aucune perte chez le fondateur.

## Courses, Budget, Calendrier en plugins intégrés

- `plugins/noyau-groceries/`, `plugins/noyau-budget/`, `plugins/noyau-calendar/` : `noyau-plugin.json` (vues `kind: "builtin"`, permissions, outil MCP) et `icon.svg`. Lot 1 : leur code reste où il est ; `server/plugin-service.js` sait quelles routes (`/api/calendar`, `/api/groceries`, `/api/mobile/groceries`, `/api/finance`) et quels outils leur appartiennent et les coupe quand le plugin est inactif ou réservé aux admins (404 `plugin-disabled`).
- Côté client, `/api/config` renvoie les interrupteurs `calendar`, `groceries`, `budget` calculés depuis l'état des plugins et le rôle du compte : sidebar, dock, Accueil mobile, palette, accès hors ligne et `viewModule()` les suivent sans changement. `/api/plugins/contributions` sert les vues, widgets et commandes des plugins actifs pour ce compte ; le shell en tire les entrées des vues tierces (barre latérale, feuille « Plus » au téléphone, palette).
- Migration de `.data/features.json` : au premier démarrage, `calendar`, `groceries`, `budget` deviennent l'état actif/inactif des plugins correspondants. Nouvelle installation : inactifs (comme aujourd'hui). Installation existante : état actuel conservé, donc le fondateur garde les siens actifs. `NOYAU_DISABLED_MODULES` / `NOYAU_ENABLED_MODULES` restent lus. `features.json` est tenu à jour à chaque changement, pour qu'un retour à une version sans plugins retrouve le même état.
- L'ancien `PUT /api/config/modules` reste accepté : pour ces trois modules, il pilote le plugin.
- Ils ne sont pas mis en avant dans le catalogue (`featured: false`) : ils prouvent le format, la vitrine reste aux extensions d'agents.
- L'outil MCP `calendar` devient une contribution du plugin Calendrier (même nom pour ne rien casser chez les clients MCP).
- « Désinstaller » un plugin intégré : il disparaît de l'interface, des routes et des outils ; ses données restent sur le disque. « Réinstaller » demande d'accepter de nouveau ses permissions. L'option « Supprimer aussi les données » (corbeille 30 jours) arrive avec les plugins tiers.
- Projets, Tâches et Notes restent du cœur (trop liés aux agents), interrupteurs actuels gardés.

## Gestionnaire (Administration > Plugins)

| Onglet | Contenu |
|---|---|
| Installés | Icône, nom, version, source, badge Vérifié / Non vérifié / Intégré, état, disponibilité (admins / membres), interrupteur, menu : Réglages, Permissions, Mettre à jour, Désinstaller, Journal. |
| Catalogue | Registre officiel (et registres ajoutés par l'admin) : recherche, catégories, fiche avec captures, permissions, licence, versions. |
| Installer depuis… | Catalogue Noyau (par défaut), URL Git https + ref, archive `.tgz`, dossier sur le serveur. Aperçu d'abord (rien n'est lancé), puis confirmation avec les permissions cochées. |

Écran d'installation : résumé, permissions en clair, avertissement si non vérifié, case « J'accepte », bouton Installer. Les membres ne voient que les plugins `members` activés, sans rien pouvoir installer.

## Catalogue communautaire

Dépôt public [getnoyau/noyau-plugins](https://github.com/getnoyau/noyau-plugins), généré depuis `plugin-kit/registry/` par `node scripts/publish-plugin-kit.mjs registry --out <clone>`. Les fiches `plugins/` et l'index signé appartiennent au dépôt public : la synchronisation ne les écrase jamais.

```
plugins/<id>/plugin.json         fiche : nom, description, dépôt, mainteneurs, catégories, raison de chaque hôte réseau
plugins/<id>/versions/<v>.json   version : commit complet, licence, plage Noyau, permissions, date
index.json + index.json.sig      généré par la CI après fusion, signé Ed25519
keys/registry.pub                clé publique, identique à server/plugin-registry-key.js
scripts/validate.mjs             CI des PR (scripts de main, jamais ceux de la PR)
scripts/build-index.mjs          reconstruit, signe et vérifie l'index
```

- **Installation** : Administration > Plugins > Installer > Catalogue Noyau (`GET /api/plugins/registry`, puis aperçu `{kind:"registry", id}`). Noyau télécharge `index.json` et sa signature depuis `raw.githubusercontent.com` (sans redirection, 5 Mo maximum), vérifie la signature sur les octets exacts, récupère le seul commit épinglé et refuse si l'id ou la version du manifest diffèrent. Un plugin du catalogue est affiché « Vérifié ».
- **Préfixe `noyau-`** : réservé aux plugins du catalogue hébergés sous `github.com/getnoyau`.
- **Clé** : la clé privée est dans le coffre (`NOYAU_PLUGIN_REGISTRY_KEY`) et dans le secret `REGISTRY_SIGNING_KEY` du dépôt du catalogue ; les PR venant de forks n'y ont jamais accès. Changer de clé impose une version de Noyau qui embarque la nouvelle clé publique.
- **CI des PR** : seuls les mainteneurs listés modifient une fiche ; une version publiée est immuable (`"yanked": true` pour la retirer) ; manifest valide et identique à la fiche ; licence OSI ; pas de binaire ni de code minifié ; 5 Mo par fichier, 20 Mo au total ; chaque `network:<hôte>` justifié. Le code du plugin n'est jamais exécuté.
- **Dépôts associés** : [noyau-plugin-template](https://github.com/getnoyau/noyau-plugin-template) (`plugin-kit/template/`) et [noyau-plugin-sdk](https://github.com/getnoyau/noyau-plugin-sdk) (`packages/plugin-sdk/` + `plugin-kit/sdk/`, validateur du manifest intégré). `test/plugin-kit.test.js` génère les trois dépôts et lance leurs propres tests.

## SDK et doc

- `packages/plugin-sdk/` (`@noyau/plugin-sdk`) : `definePlugin({ tools, routes, actions, hooks, setup })`, `ctx.storage`, `ctx.secrets`, `ctx.fetch`, `ctx.noyau.notes/todos/threads…`, `blocks.*` pour construire les blocs, `testPlugin()` pour les tests unitaires sans Noyau, `noyau-plugin validate|pack|dev`.
- `plugin-examples/hello/` : un outil MCP, un widget, un réglage. Moins de 60 lignes.
- `docs/plugins-guide.md` : « Créer un plugin » pas à pas, de `npm create` à la PR au registre.

## Ce qu'on reprend de Paseo

Paseo (`paseo-plugin.json`) : plugins installés sur le daemon, visibles sur tous les clients. Étudié pour la conception, aucun code repris.

| Repris | Comment chez Noyau |
|---|---|
| Un processus par plugin, dialogue IPC, outils exécutés dans le plugin (l'agent ne voit que leur description) | Idem, plus permissions Node et API filtrée. |
| Crochets `sujet.opération.before/after`, demande de remplacement, `agent.open.before` rejoué à chaque lancement | Idem, avec permissions, délais courts et limite de relances. |
| Fournisseurs comme plugins, avec raccourci pour les agents qui parlent ACP | Lot 4 : fournisseur déclaratif (schéma `engine-registry.js`) d'abord ; fournisseur ACP via `server/acp-client.js` ensuite. |
| Points d'extension : écrans, barre latérale, panneaux d'agent / de fichier, palette, slash, pastilles et contrôles du composeur, sources de pièces jointes, rendu et transformation des éléments du fil, réglages, thèmes | Même liste, mais en blocs déclaratifs (ou iframe isolée) au lieu de code. |
| Registre en JSON statique, version épinglée : Git + commit complet, ou archive + intégrité | Idem, plus `index.json` signé. |
| Sources : `owner/slug`, Git + ref, dossier local, sous-chemin `:dossier` pour un monorepo | Idem (npm en option plus tard). |
| Mise à jour en candidat : vérifiée puis activée, l'ancienne version tourne en cas d'échec | Idem. |
| Réglages versionnés par plugin, portée hôte ou appareil | Idem (`scope: "server"` ou `"device"`). |
| Interrupteur global « plugins tiers », coupé par défaut | Idem dans Administration > Plugins. |

| Écarté | Pourquoi |
|---|---|
| Plugins « de confiance, sans bac à sable » | Noyau est multi-utilisateur et vise un catalogue communautaire : permissions et isolation obligatoires. |
| Code client compilé puis exécuté par `eval` dans l'app | Un plugin tiers aurait la session de l'utilisateur. Remplacé par blocs déclaratifs + iframe sans même origine. |
| Commandes `build` lancées à l'installation | Exécution arbitraire sur l'hôte. Le registre publie des archives déjà construites. |
| `wrap` (préfixe de commande) ouvert aux plugins | Réservé aux intégrés. |

## Vues tierces (lot 2)

- `kind: "blocks"` : le plugin renvoie des blocs (`shared/plugin-blocks.js` : titre, texte, encadré, chiffre, liste, bouton, lien, séparateur, rangée, formulaire), nettoyés par le serveur, rendus par Noyau avec ses composants. Boutons et formulaires appellent `POST /api/plugins/<id>/actions/<action>`.
- `kind: "frame"` : `GET /api/plugins/<id>/frame/<vue>` donne une adresse `/plugin-frame/<jeton>/…` signée (plugin, vue, compte, 1 h). Page servie depuis le dossier de la vue seulement, CSP `sandbox allow-scripts allow-forms` (origine opaque : ni cookies ni stockage de Noyau), `connect-src 'none'`. L'iframe parle à Noyau par `postMessage` (`noyau:action` → `noyau:result`), limité aux actions du plugin, au nom du compte connecté. Images du paquet par `noyau:asset` (`GET /api/plugins/<id>/assets/<chemin>` : chemin normalisé sous `ui/` ou `assets/`, chaque segment vérifié sans lien symbolique, type lu dans les octets, `nosniff`, CSP `default-src 'none'; sandbox` ; contrôlées aussi à l'installation). Liens (`noyau:open`), partage de texte (`noyau:shareText`), fichier texte (`noyau:download`) et rappels locaux (`noyau:reminders`) : règles dans `docs/plugins-guide.md`.
- Identifiant côté client : `plugin:<id>/<vue>` (`src/plugin-views.jsx`).
- Membres : Réglages > Plugins liste les plugins installés ; « Demander » sur ceux qui ne leur sont pas ouverts prévient les admins, qui voient la demande dans le gestionnaire.

## Découpage proposé

| Lot | Contenu | Tests |
|---|---|---|
| 1 | Validateur de manifest, état des plugins, migration `features.json`, Courses/Budget/Calendrier en plugins intégrés, registre de contributions côté client, Administration > Plugins (liste, activer, désactiver, désinstaller, disponibilité) | unitaires validateur + migration ; e2e gestionnaire et navigation |
| 2 | Processus isolé, SDK, routes `/api/plugins/<id>`, stockage, secrets, outils MCP, widgets et vues en blocs, installation depuis dossier local / archive / Git, plugin exemple | unitaires runtime (permissions refusées, accès disque refusé, délais) ; e2e installation du plugin exemple |
| 3 | Contenu `registry/`, CI, signature, catalogue et mises à jour dans le gestionnaire | unitaires validate/build-index/vérification de signature ; e2e catalogue avec registre factice |
| 4 | Points d'extension agents : crochets de cycle de vie, serveurs MCP injectés, fournisseurs, slash, pastilles du composeur, éléments de fil, vues `frame` | unitaires crochets ; e2e slash et élément de fil |
| 5 | Thèmes, guide « Créer un plugin », finition | e2e thème |

Chaque lot : branche à part ou commits séparés sur `agent/plugins`, rapport à Noyau, rien déployé.

## Décisions (validées par Noyau)

1. Blocs déclaratifs d'abord ; vues `frame` (iframe isolée) avancées au lot 2 à la demande de Noyau.
2. Registre : dépôt `noyau-plugins`, créé plus tard par le fondateur.
3. Les membres n'installent rien : bouton « Demander » vers l'admin.
4. Drapeau de permissions Node choisi selon la version détectée (voir Exécution isolée).
5. Contrôle de propriété U2 appliqué aux données des plugins et aux crochets d'agents.
6. Courses, Budget, Calendrier : inactifs sur une nouvelle installation, état conservé chez le fondateur, absents de la mise en avant du catalogue.
