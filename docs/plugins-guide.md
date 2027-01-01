# Créer un plugin Noyau

Exemple complet : `examples/plugins/hello/` (outil MCP, vue en blocs, page en iframe, widget, réglage). Conception et sécurité : `docs/plugins.md`.

## 1. Dossier

```
mon-plugin/
  noyau-plugin.json   manifest (obligatoire)
  server.js           code serveur (optionnel), export par défaut definePlugin({...})
  icon.svg            icône monochrome (optionnelle)
  ui/index.html       page d'une vue « frame » (optionnelle)
  package.json        "type": "module", devDependency @getnoyau/plugin-sdk
```

Pas d'étape de build à l'installation : livrez du JavaScript prêt à tourner. Noyau fournit `@getnoyau/plugin-sdk` au plugin installé ; n'embarquez pas d'autres `node_modules` (ils ne sont pas servis aux iframes et alourdissent l'archive).

Installez le SDK depuis npm avec `npm install --save-dev @getnoyau/plugin-sdk` (licence MIT). Les plugins qui importent encore l'ancien nom `@noyau/plugin-sdk` continuent de fonctionner : Noyau fournit le SDK sous les deux noms.

## 2. Manifest

```json
{
  "manifestVersion": 1,
  "id": "mon-plugin",
  "name": "Mon plugin",
  "version": "1.0.0",
  "description": "Ce que fait le plugin, en une phrase.",
  "author": { "name": "Léa Bernard" },
  "license": "MIT",
  "noyau": ">=0.229.0",
  "availability": "members",
  "permissions": ["notes:read", "network:api.example.org"],
  "server": "server.js",
  "contributes": {
    "tools": [{ "name": "resume", "description": "…", "inputSchema": { "type": "object" } }],
    "views": [{ "id": "home", "title": "Mon plugin", "nav": "sidebar", "kind": "blocks" }],
    "settings": [{ "key": "jeton", "label": "Jeton d'API", "type": "secret" }]
  }
}
```

- `id` : minuscules, chiffres, tirets. Ne commence pas par `noyau-` (réservé aux plugins officiels : catalogue signé ou dépôt Git de `github.com/getnoyau`).
- `availability` : `admins` ou `members`, valeur proposée ; l'admin décide.
- `permissions` : ne demandez que ce dont vous avez besoin, l'admin les voit en clair avant d'installer. Liste et niveaux de risque : `docs/plugins.md`, section Permissions.
- `views[].kind` : `blocks` (rendu par Noyau) ou `frame` (avec `entry`, page HTML isolée). `nav` : `sidebar` ou `more`.

Vérifier : `npx noyau-plugin validate`.

## 3. Code serveur

```js
import { blocks, definePlugin } from "@getnoyau/plugin-sdk";

export default definePlugin({
  tools: {
    resume: async (args, ctx) => {
      const notes = await ctx.noyau.notes.list();
      return { total: notes.length };
    },
  },
  routes: { "GET /etat": async (request, ctx) => ({ ok: true }) },
  actions: { vider: async (payload, ctx) => ctx.storage.delete("liste") },
  views: {
    home: async (payload, ctx) => blocks.view("Mon plugin",
      blocks.stat("Éléments", String(((await ctx.storage.get("liste")) || []).length)),
      blocks.button("Vider", "vider"),
    ),
  },
});
```

Une route renvoie un objet JSON, `{ status, body }`, ou du texte (`{ status, body: "…", headers: { "content-type": "text/csv" }, filename }`). Une route GET ouverte par le navigateur (retour d'une connexion bancaire ou OAuth) peut renvoyer `{ status: 303, body: null, redirect: { view: "<id de vue>" } }` : Noyau construit lui-même l'adresse d'une vue déclarée du plugin, jamais une adresse fournie par le plugin.

Retour d'un site tiers (permission `returns`, `contributes.returns: ["/oauth/callback"]`, 1 à 5 chemins GET fixes) : le site tiers renvoie le navigateur vers `/api/plugins/<id>/return/oauth/callback`. Cette page sans session ne fait que relancer le navigateur, sur le même site, vers `/api/plugins/<id>/routes/oauth/callback` avec la query seulement (4 Ko au plus, 30 retours par minute et par adresse). La route ne tourne qu'avec le `state` obtenu par `await ctx.returns.state()` au lancement, pour ce compte : usage unique, 10 minutes. Sans lui, ou avec celui d'un autre compte, Noyau répond 403 (`code: "return-state"`) sans appeler le plugin ; passez donc ce `state` au site tiers tel quel.

Service à relier avec une clé (`contributes.connections: [{ "id": "zernio", "title": "Zernio", "route": "PUT /connections/zernio", "field": "key" }]`, permission `secrets:account`) : un agent peut demander à relier ce service avec une valeur du coffre de son projet. Une fois la carte acceptée par la personne, Noyau appelle cette route (POST ou PUT, chemin fixe) avec `{ "key": "…" }`. Si l'agent désigne un projet, le corps contient aussi `"project": "<id du projet>"` : gardez alors la clé pour ce seul projet. Répondez 2xx seulement si la clé fonctionne. Votre réponse n'est montrée à personne.

Clé créée par un agent (`"create": "zernio"` dans la connexion) : la page demande `noyau:connect` et Noyau ouvre sa propre fenêtre. Un agent crée la clé dans le Chrome de la personne et la range au coffre du projet sans la voir, puis Noyau la vérifie et appelle votre route avec la clé et le projet. Un refus 4xx avec `{ "error": "…" }` s'affiche tel quel. Détails dans `docs/plugins.md`.

`ctx` donné à chaque appel :

| Clé | Rôle |
|---|---|
| `ctx.profile` | `{ id, admin }` du compte qui appelle. Toutes les données suivent ce compte. |
| `ctx.storage` | `get`, `set`, `delete`, `list` : stockage JSON du plugin pour ce compte (1 Mo). |
| `ctx.settings` | Réglages non secrets choisis par l'admin. |
| `ctx.secrets.get(clé)` | Réglage `secret`, déchiffré à la demande. |
| `ctx.accountSecrets.get/set/delete(nom)` | Secret propre au compte (clé privée, jeton d'API), permission `secrets:account` : scellé par Noyau hors de `ctx.storage`, jamais renvoyé à une page. Texte de 16 000 caractères au plus, 20 par compte. |
| `ctx.returns.state()` | Permission `returns` : `state` à usage unique (10 min) pour ce compte, à transmettre au site tiers ; Noyau le vérifie au retour, avant d'appeler la route. |
| `ctx.fetch(url, init)` | https seulement, vers les hôtes d'une permission `network:`. `fetch`, `net`, `http` directs sont bloqués. |
| `ctx.files.get(id)` / `delete(id)` | Photo ou vidéo choisie dans la page (`noyau:upload`), permission `files:device` : `{ id, name, type, size }`, gardée une heure pour ce compte. `ctx.fetch(url, { method, headers, file: id })` l'envoie en flux (5 min au plus, hors du délai de la route). Avec `form: { name, fields }`, il part en `multipart/form-data` (POST par défaut) : `name` est la partie du fichier (`source` sinon), `fields` au plus 20 champs texte et 100 000 caractères ; Noyau nomme le fichier. Un plugin qui utilise `form` doit exiger la version de Noyau qui l'a. Un autre corps binaire (`Uint8Array`, `ArrayBuffer`, `Blob`) est limité à 5 Mo. |
| `ctx.files.fromProject({ projectId, name })` | Permission `projects:files` : copie d'une image ou d'une vidéo des fichiers partagés du projet, nommée par `ctx.noyau.projects.files`. Rend `{ id, name, type, size }`, utilisé ensuite comme un fichier choisi sur l'appareil, avec les mêmes limites. |
| `ctx.noyau.comments.*` | Permission `projects:comments` : lit la file et l'historique (`view`, `log`) et agit pour le propriétaire depuis une route interactive (`setNetwork`, `resumeNetwork`, `setPaused`, `editCard`, `openCard`, `sendCard`, `settleCard`, `skipCard`). Les consentements de risque ou d'envoi automatique (`confirmRisk`, `confirmConsent`, `confirmOwnConsent`) sont toujours refusés (`403 consentInNoyau`) et doivent être donnés dans Noyau : la page les demande avec `noyau:comments`. Sur un réseau automatique, un nombre par jour au-dessus du nombre conseillé (3, ou 1 sur Reddit ; 50 pour les réponses) demande la même confirmation. |
| `ctx.noyau` | `notes.list/create`, `todos.list`, `projects.list`, `threads.list`, `notify` : API de Noyau au nom du compte, selon les permissions. `notify({ title, body, view, item, tag })` peut ouvrir une vue du plugin sur un élément précis ; un même `tag` n'entre qu'une fois dans les notifications (`{ sent: false }` ensuite). |
| `ctx.device` | Appareil associé qui appelle une route ouverte aux appareils : `{ id, profileId, label }`, sinon `null`. |
| `ctx.media.thumbnail(url, options)` | Vignette WebP (`{ dataUrl, width, height, bytes }`), permission `media:thumbnail`. `options` : `size` (16 à 512), `quality` et `fit` ; carrée sur fond blanc, ou aux proportions de l'image avec `fit: "inside"`. |
| `ctx.media.video(url)` | Titre, description et sous-titres d'une vidéo YouTube, TikTok ou Instagram, permission `media:video`. |
| `ctx.web.read(url)` | Texte d'une page publique quelconque (robots.txt respecté), permission `web:read`. |
| `ctx.web.capture(url, { responses, html })` | Réponses d'une page rendue par un navigateur isolé, hôtes `network:` seulement, permission `web:capture`. |
| `ctx.ai.complete({ system, prompt, json })` | Réponse du modèle de Noyau au nom du compte, permission `ai:complete`. |
| `ctx.ai.complete({ ..., web: true })` | Le modèle cherche sur le web et lit des pages publiques en répondant (aucun autre outil, aucune connexion), permission `ai:web` en plus. |
| `ctx.log(...)` | Journal visible dans Administration > Plugins. |

Tâches de fond (permission `schedules`) : `schedules: { prix: async (ctx) => {} }` et, dans le manifest, `contributes.schedules: [{ "id": "prix", "every": "6h" }]`. Pas de compte dans une tâche : `ctx.storage` refuse, `ctx.sharedStorage` sert. Avec `"scope": "account"`, la tâche tourne une fois par compte qui a des données dans le plugin, avec son `ctx.storage` et ses secrets (dans `testPlugin` : `schedule("prix", { as: "sam" })`). `ctx.schedules.run("prix")` la lance sans attendre (`{ started: false }` si elle tourne déjà) : utile pour traiter une file posée par une route. Dans `testPlugin`, `schedule("prix")`, `route(..., { device: true })` et les options `thumbnail`, `video`, `web`, `capture` et `ai` simulent ces cas.

Le processus du plugin n'a ni disque en écriture, ni réseau direct, ni variables d'environnement, ni sous-processus. Délais : 10 s par route, 60 s par outil.

Les outils apparaissent dans le serveur MCP de Noyau sous le nom `p_<id>__<outil>` (tirets changés en `_`), pour les jetons de portée « agents ».

## 4. Vues

Blocs (`packages/shared/plugin-blocks.js`) : `heading`, `text`, `notice`, `stat`, `list`, `button`, `link`, `divider`, `row`, `form`. Un bouton ou un formulaire appelle une action ; la vue se recharge ensuite.

Page `frame` : servie dans une iframe sans même origine (ni cookies, ni stockage, ni réseau). Elle parle à Noyau par messages :

```js
window.parent.postMessage({ type: "noyau:action", id: 1, action: "vider", payload: {} }, "*");
window.addEventListener("message", (event) => {
  if (event.source === window.parent && event.data?.type === "noyau:result") console.log(event.data.result ?? event.data.error);
});
```

Scripts et styles : fichiers du dossier de la vue (`<script src="app.js">`) ou en ligne.

Messages de la page (réponse `noyau:result` avec le même `id`, `result` ou `error`, et en cas d'échec le code HTTP `status` et, après une limite de débit, `retryAfter` en secondes) :

| Message | Champs | Règles |
|---|---|---|
| `noyau:action` | `action`, `payload` | Action déclarée du plugin. |
| `noyau:request` | `path`, `method`, `body` | Routes du plugin seulement (`/api/plugins/<id>/routes/…`). |
| `noyau:offline` | `op`, `collection`, `recordId`, `data` | Collections déclarées dans `contributes.offline`. |
| `noyau:asset` | `path` (`assets/img/tomate.webp`) | Rend un `Blob` (à afficher avec `URL.createObjectURL`). Images du paquet installé, sous `ui/` ou `assets/` : webp, avif, png ou jpg, 512 Ko chacune, 10 Mo en tout, type lu dans les octets ; ni lien symbolique ni `..`. Gardées sur l'appareil pour le hors-ligne. |
| `noyau:open` | `url` | https seulement, sans identifiants ; l'hôte (normalisé, punycode) doit figurer dans les permissions `network:`. Avec `network:*`, l'utilisateur confirme le domaine affiché. Après un geste dans la page. |
| `noyau:shareText` | `text`, `title` | Feuille de partage du système, sinon copie. 10 000 caractères au plus, après un geste dans la page. |
| `noyau:upload` | `file` (`File` d'un `<input type="file">`) | Permission `files:device`. Rend `{ id, name, type, size }` ; la page donne ensuite cet `id` à une route du plugin. JPEG, PNG, WebP ou GIF (20 Mo), MP4, MOV ou WebM (100 Mo), type lu dans les octets. Pendant l'envoi, la page reçoit `noyau:progress` (`id`, `progress` de 0 à 1). |
| `noyau:download` | `path`, `filename` ou `content`, `filename`, `mimeType` | Fichier d'une route GET du plugin, texte produit par la page (1 Mo, `text/plain`, `text/calendar`, `text/csv`, `text/markdown`), ou image en data URL base64 (8 Mo, PNG, JPEG, WebP, GIF, SVG ; l'extension suit le type). Nom assaini. |
| `noyau:reminders` | `reminders: [{ id, title, body, at, view }]`, `ask` | Permission `notifications`. Remplace tous les rappels locaux du plugin sur l'appareil (app seulement, sinon `{ native: false }`). 64 au plus, titre 80 et texte 240 caractères, date future à moins d'un an. Identifiants propres au plugin ; effacés quand le plugin est désinstallé ou fermé. Rend `permission` : `granted`, `denied` ou `prompt`. Un refus est rendu tel quel, sans nouvelle demande ; `ask: false` ne demande jamais. |
| `noyau:cache` | `op` (`get`, `set`, `delete`, `keys`, `clear`, `usage`), `key`, `value` | Permission `storage:device`. Cache clé/valeur de la page sur l'appareil (IndexedDB propre au plugin), valeurs JSON, 5 Mo au plus par plugin, entrées du compte connecté seulement. Effacé à la désinstallation, quand la permission est retirée et à la déconnexion. |
| `noyau:connect` | `op` (`status` ou `start`), `service`, `project` | Connexion déclarée avec `create`. Rend `{ available, setup: { status, error } \| null, stored, locked? }`, jamais la clé ; `stored` : le coffre du projet l’a déjà. `start` demande un geste dans la page et ouvre la fenêtre de Noyau. |
| `noyau:comments` | `op` (`settings`, `connect` ou `start`), `project`, `network`, `change` | Permission `projects:comments`. Ouvre la fenêtre de Noyau par-dessus la page : consentement à un mode automatique, clé d'API d'un réseau, ou démarrage des commentaires. `change` accepte `isOn`, `mode`, `dailyMax`, `ownAnswersOn`, `ownMode`, `ownDailyMax` et `account` (retenu seulement si Noyau connaît ce compte). Les noms affichés viennent du serveur. Propriétaire du projet seulement, après un geste dans la page, une fenêtre à la fois ; une demande faite juste après la fermeture d'une fenêtre attend jusqu'à 5 secondes. Rend `{ confirmed }`, sans rien d'autre : relire ensuite les réglages. |
| `noyau:share` | `title`, `kindLabel`, `sharing`, `members` | Permission `sharing`. Ouvre le dialogue de partage et rend le réglage choisi (`null` si annulé). Avec `members: true`, rend `{ sharing, members: [{ name, avatar }] }` : nom d'affichage et avatar (`Blob` ou `null`) des comptes choisis, jamais l'e-mail. |
| `noyau:item` | | Élément à ouvrir, donné par `item` dans la notification touchée, sinon `null`. Rendu une seule fois. La page reçoit un message `noyau:item` sans `id` quand un élément arrive alors qu'elle est déjà ouverte : elle le demande alors. Un lien vocal (`contributes.voice.links`) rend `{ link, params }` : `link` est l'`id` déclaré, `params` peut être vide. |
| `noyau:opened` | `link`, `showing` | Après avoir suivi un lien vocal : l'`id` suivi et le titre de ce qui est affiché. Sans ce message, l'assistant dit que la page n'a pas confirmé. `onItem` de `@getnoyau/plugin-sdk/page` s'en charge. |
| `noyau:navigate`, `noyau:core`, `noyau:context` | | Écrans de Noyau, données accordées, thème et langue. `noyau:navigate` avec `{ view: "projects", project: "<id>", tab: "browser" }` ouvre le navigateur de ce projet (un Noyau plus ancien ouvre la page Projets). |

Images distantes : une balise `<img src="https://…">` s'affiche si son hôte figure exactement dans les permissions `network:` (pas `*.domaine`). Avec `network:*`, aucune image distante : passer par `noyau:asset` ou une route du plugin.

Hors ligne : `contributes.offline` garde des vues, met des actions en file et donne une collection locale synchronisée (message `noyau:offline` côté iframe, `storedCollection` côté serveur). Détails : `docs/offline.md`.

## 5. Essayer sans Noyau

```sh
npx noyau-plugin dev                                 # liste outils, routes, actions, vues
npx noyau-plugin dev --call=tool:resume --args='{}'  # appelle un outil
```

Tests unitaires avec `testPlugin` (stockage en mémoire par compte, permissions vérifiées comme sur le serveur) :

```js
import { testPlugin } from "@getnoyau/plugin-sdk";
import plugin from "../server.js";

const bench = testPlugin(plugin, { permissions: ["notes:read"], noyau: { notes: { list: [{ id: "n1" }] } } });
console.log(await bench.tool("resume"));               // { total: 1 }
console.log(await bench.tool("resume", {}, { as: "sam" })); // autre compte, autre stockage
```

## 6. Installer

1. `npx noyau-plugin pack` → `mon-plugin-1.0.0.tgz`.
2. Administration > Plugins > Installer un plugin : archive `.tgz`, dépôt Git https (avec ref), ou dossier sur le serveur.
3. Analyser : Noyau montre l'auteur, la version, les permissions (« nouvelle » pour celles ajoutées depuis la version installée) et l'avertissement « Non vérifié ». Rien n'est lancé à ce stade.
4. Cocher « J'ai lu l'avertissement… », Installer, puis activer et choisir la disponibilité.

Une nouvelle version s'installe de la même façon ; l'ancienne est retirée une fois la nouvelle en place. Désinstaller garde les données, sauf si « Supprimer aussi ses données » est coché (corbeille 30 jours).

## 7. Publier

Le plus simple est de partir de [noyau-plugin-template](https://github.com/getnoyau/noyau-plugin-template) (bouton « Use this template »).

1. Poussez un commit de votre dépôt public et copiez son empreinte complète (40 caractères).
2. Ouvrez une PR sur [getnoyau/noyau-plugins](https://github.com/getnoyau/noyau-plugins) qui ajoute `plugins/<id>/plugin.json` et `plugins/<id>/versions/<version>.json` (format dans son README).
3. La CI vérifie le paquet à ce commit, sans l'exécuter ; un mainteneur relit le code et les permissions, puis fusionne. L'index signé est republié et le plugin apparaît dans Administration > Plugins > Installer > Catalogue Noyau.

Pour une nouvelle version, ajoutez un fichier sous `versions/` ; les versions publiées ne changent plus. Hors catalogue, le dépôt Git ou l'archive `.tgz` s'installent toujours directement.
