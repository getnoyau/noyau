# Playbooks et menu « + Nouveau »

Un playbook est un objectif complet (publier sur l'App Store, lancer des YouTube Shorts…) qu'on applique à tout moment à un projet. Noyau suit son état ; les agents du projet font le travail ; le fondateur ne fait que ce qu'aucune API ne permet.

## Menu « + Nouveau »

Remplace le bouton « Nouvel agent » de l'en-tête et l'action de la palette (Ctrl K). Le bouton « Nouvel agent » de la conversation (délégation) ne change pas.

| Groupe | Choix | Création réutilisée |
|---|---|---|
| Agir | Agent | `NewSessionModal` |
| | Équipe | événement `noyau:team-launch` |
| | Playbook | catalogue des playbooks (nouveau) |
| | Automatisation | Réglages › Automatisations, éditeur ouvert (`noyau:new-automation`) |
| Équiper | Skill | vue Skills, dialogue de création (`noyau:new-skill`) |
| | Connecteur MCP | Réglages › Accès API et MCP |
| Organiser | Tâche | `POST /api/todos` (création existante), puis vue Tâches |
| | Note | `POST /api/notes`, puis ouverture de la note |
| | Projet | `ProjectModal` |

Plugins exclus (installation réservée à l'admin). Une ligne d'explication par choix ; clavier (flèches, Entrée, Échap).

## Format d'un playbook

Fichier JSON déclaratif versionné dans le dépôt : `playbooks/<id>.json`. Textes en `{ fr, en, es, de }` (test : chaque texte des playbooks livrés a les quatre langues). Logique pure partagée serveur et navigateur : `shared/playbook-plan.js` (`plan`, `runView`, `catalogCard`, `catalogOrder`, `planCounts`, `defaultSettings`).

| Champ | Contenu |
|---|---|
| `id`, `version`, `icon`, `level` | identité ; `level: "full" \| "skeleton"` (esquisse : grandes étapes, l'agent précise au lancement ; badge « Esquisse », classée après les playbooks complets) |
| `category`, `cover`, `duration`, `services[]`, `author`, `license` | vitrine : catégorie, image WebP 1280×720 de `playbooks/covers/` (obligatoire, test : fichier présent, aucune image orpheline), durée, logos des services, auteur, licence |
| `stages[]` | `{ id, title }` : étapes de la barre (Prérequis → Accès → Préparation → Validation → Publication) |
| `title`, `summary`, `goal`, `done` | objectif et définition de « fini » |
| `stack[]` | pile conseillée : `{ label, why }` |
| `access[]` | jetons de la séance des accès : `{ id, service, title, url, scopes[], tips, fields[], verify, revokeUrl, when?, optional? }` ; `fields[]` = `{ name, label, role?, file?, optional?, shared? }` (nom au coffre ; `shared` = repris d'un autre jeton, jamais révoqué avec celui-ci) |
| `prerequisites[]` | comptes, documents : `{ id, title, url, detect }` ; non détecté = confirmé à la main (« C'est fait ») |
| `steps[]` | `{ id, title, detail, tips?, stage, lane, needs[], kind, access?, gate, when?, copy?, url? }` |
| `agents[]` | rôles : `{ role, match[], title, prompt }` ; un agent du projet dont le nom ou la description contient un mot de `match` est réutilisé |
| `automations[]` | `{ key, name, schedule, prompt }` ; créées une fois, marquées `playbook:<run>:<key>` |
| `settings[]` | questions du quiz : `{ id, type: "choice", question, why, options[{ id, label, services[] }], recommend }` |
| `warnings[]` | avertissements affichés au démarrage (ex. apps non auditées publiées en privé) |

- `kind` : `access` (séance des accès), `manual` (séance manuelle, sans API), `founder` (compte, conditions, paiement, publication, signature : tout pré-rempli), `auto` (agent).
- `gate` par défaut : `auto`, `approve` (je valide), `manual` (je le fais). Réglable par étape et par run.
- `lane` : les étapes d'une même phase et de lanes différentes tournent en parallèle.
- `when` : `{ setting: [valeurs] }` ; l'étape ou l'accès n'existe que pour ces réponses. Les étapes retirées gardent leur état : rejouer le quiz ne perd rien de compatible.
- `tips` : conseils repliables sur chaque étape et chaque accès.
- `detect` : inventaire. `secrets[]` (noms au coffre), `files[]` (chemins du dépôt), `agent` (rôle), `cloudflare` (`zone`, `worker`, `d1`), `automation` (clé).

## Modèle de données

`<data>/playbooks.json`, une entrée par run :

```
run = { id, playbookId, version, projectId, profileId, status: active|paused|done|removed,
  settings, gates: { stepId: gate }, steps: { stepId: { state, by, at, note } },
  access: { secret: { ok, checkedAt, error } }, created: [{ kind, id, label }],
  agentIds: [], startedAt, updatedAt }
state = todo | doing | waiting | done | skipped
by = inventory | agent | founder
```

`<data>/reviews.json`, file « À valider » commune :

```
item = { id, projectId, runId?, stepId?, kind: text|image|video|file, title, text, caption,
  media: { file?, url? }, scheduledAt?, status: pending|approved|rejected,
  comments: [{ id, at, author, text, appliedAt? }], revisions: [{ at, text, caption, by }],
  createdBy: { agentId, name }, decidedAt? }
```

## Cycle de vie

1. **Appliquer** : `POST /api/projects/:id/playbooks { playbookId }`. Si un run actif ou en pause existe déjà, il est repris (idempotent, aucun doublon).
2. **Inventaire** avant toute question : noms du coffre du projet (noms seuls), fichiers du dépôt, agents du projet, automatisations existantes, Cloudflare si un jeton vérifié existe. Les étapes détectées passent à `done` (`by: inventory`).
3. **Séance des accès** (une seule) : pour chaque jeton manquant, lien direct, droits exacts à cocher, champ « coller » qui écrit au coffre du projet (`vault.save`) puis vérifie aussitôt par un appel API. La valeur ne revient jamais à l'interface.
4. **Équipe** : agents réutilisés si leur rôle colle, sinon créés ; ils reçoivent le brief (`scripts/noyau-playbook.mjs`). Automatisations ajoutées sans toucher aux autres.
5. **Exécution** : les agents passent les étapes `auto` à `doing` puis `done` ; une étape `approve` passe par la file « À valider » ; une étape `manual` ou `founder` va dans « À faire par toi ».
6. **Séance manuelle** (une seule) : toutes les étapes sans API regroupées, liens directs et textes prêts à copier.
7. **Pause / retrait** : pause = plus aucun envoi aux agents, automatisations du run en pause. Retrait : garder ou supprimer ce qui a été créé (automatisations, agents créés par le run). À la fin : révoquer ou garder chaque jeton (lien de révocation + retrait du coffre).

## « À faire par toi »

Une seule liste par projet, tous runs actifs confondus : étapes `manual`/`founder`, jetons manquants, éléments `pending` de la file « À valider ». Tri par blocage : nombre d'étapes qui en dépendent (transitivement), puis ordre du playbook.

## Vérificateurs de jetons

| `verify` | Appel |
|---|---|
| `cloudflare` | `GET /client/v4/user/tokens/verify` |
| `github` | `GET api.github.com/user` |
| `stripe` | `GET api.stripe.com/v1/balance` |
| `appstore` | JWT ES256 (.p8 + Key ID + Issuer) puis `GET /v1/apps?limit=1` |
| `appstore-iap` | clé In-App Purchase (distincte de la clé API) : JWT ES256 avec `bid`, `GET /inApps/v1/transactions/<fictif>` en sandbox ; 404 = clé acceptée, 401 = refusée |
| `google-sa` | JWT RS256 du compte de service, échange OAuth `androidpublisher` |
| `youtube` | `GET youtube/v3/channels?mine=true` |
| `tiktok` | `GET open.tiktokapis.com/v2/user/info/` |
| `instagram` | `GET graph.facebook.com/me` |
| `shopify` | `GET <boutique>/admin/api/…/shop.json` |
| `present` | présence et format seulement (clé sans API de test) |

## Écrans

Vue `playbooks` (`src/playbooks-view.jsx`, `?view=playbooks`), ouverte par « + Nouveau › Playbook ».

- **Catalogue** : cartes (couverture, titre, phrase, catégorie, badge « Esquisse », durée, « N actions de ta part », logos), filtres par catégorie, runs du projet et « À faire par toi ».
- **Détail** : objectif, fini, aperçu des étapes par stage, séance des accès, validations, stack, auteur/version/prix/licence, « Appliquer au projet ».
- **Skills** (fiche d'un playbook) : skills qu'il installe ou utilise (`skills` du JSON : nom, pourquoi, étape, source, `builtin`), état Installé / Non installé / Fourni avec Claude Code, clic vers la fiche du skill ; la fiche d'un skill liste en retour les playbooks qui s'en servent (`src/skill-links.js`).
- **Quiz** (au premier lancement, rejouable) : une carte par question, choix illustrés, badge « Recommandé » avec le pourquoi, « Je ne sais pas, choisis pour moi », compteur d'actions qui baisse en direct.
- **Prérequis** : en place (inventaire) / manquant, « C'est fait ».
- **Run** : barre des stages (stage courant, %, ce qui bloque et qui débloque, « Y aller »), onglets Étapes / Accès / Séance manuelle / Prérequis / Réponses, gate réglable par étape auto, Lancer les agents / Revérifier / Pause / Retirer (garder ou tout supprimer, jetons à révoquer).
- **Séance des accès** : un jeton à la fois, coffre déverrouillé, champs masqués vidés après envoi, vérification immédiate.
- **Démo** : `src/demo/playbooks-demo.js` rejoue le même plan partagé (coffre factice), testé par `e2e/playbooks.spec.mjs` (audit 1280/390, thèmes noyau et clair, fr/en/de).
- **À valider** : liste + aperçu (image, vidéo, texte), édition directe du texte et de la légende, commentaires horodatés (marqués appliqués par l'agent), Valider / Refuser.

## API

| Route | Usage |
|---|---|
| `GET /api/playbooks` | catalogue |
| `GET/POST /api/projects/:id/playbooks` | runs du projet ; appliquer (ou reprendre) |
| `GET/PATCH/DELETE /api/projects/:id/playbooks/:run` | détail ; pause, gates, réglages ; retrait (`keep`) |
| `POST …/:run/inventory` | relancer l'inventaire |
| `POST …/:run/launch` | brief des agents (réutilisés ou créés) |
| `POST …/:run/steps/:step` | état d'une étape (agent ou fondateur) |
| `POST …/:run/access/:item` | coller + vérifier (fondateur, en-tête `X-Noyau-Vault`) |
| `GET /api/projects/:id/todo-founder` | liste « À faire par toi » |
| `GET /api/projects/:id/reviews[/:item]` | file « À valider » (`?status`, `?run`) |
| `PATCH …/reviews/:item` | éditer texte/légende (fondateur, en attente seulement ; l'ancienne version passe dans `revisions`) |
| `POST …/reviews/:item/comments` | commentaire horodaté ; l'agent auteur est prévenu |
| `POST …/reviews/:item/decision` | `approve` / `reject` + note ; ferme ou rouvre l'étape liée |

Agents : `GET /api/agent/playbooks`, `POST /api/agent/playbooks/:run/steps/:step`, `GET/POST /api/agent/reviews`, `POST /api/agent/reviews/:item/applied` via `scripts/noyau-playbook.mjs` (`status`, `step`, `review`, `comments`, `applied`), autorisées dans `agent-route-policy.js` (jamais la séance des accès ni la décision).

## File « À valider »

- Stockage : `reviews.json` (`server/reviews.js`), éléments `rv_…` : `kind` (text, image, video, file), `title`, `text`, `caption`, `media` (`file` du projet ou `url` https), `scheduledAt`, `runId`/`stepId`, `revisions` (30 max), `comments` (`author.kind` founder/agent, `appliedAt`), `status` pending/approved/rejected.
- Dépôt agent : `noyau-playbook review --title … --kind image --file post.png [--text-file …] [--run R --step S]`. Même `runId`+`stepId` non validé = nouvelle révision du même élément (ou `--id`). Un élément validé refuse un nouveau dépôt (409).
- Étape liée : le dépôt la passe en `waiting` ; « À faire par toi » montre un seul élément « À valider » au lieu de l'étape. Valider = étape `done` ; Refuser = étape `doing`, note transmise à l'agent pour redéposer.
- Commentaires : chaque commentaire fondateur est envoyé à l'agent auteur ; `noyau-playbook comments` liste les retours ouverts, `applied <item> [ids]` les marque appliqués.

## Limites

- Création de comptes, acceptation de conditions, paiement, publication des stores et signature : fondateur, tout pré-rempli.
- Réseaux sociaux : API officielles (YouTube Data API, TikTok Content Posting, Instagram Graph) ou service tiers Zernio, au choix dans les réglages. Pas de comptes créés automatiquement.
  - YouTube : depuis le 2 novembre 2026, un projet non audité n'est plus limité au privé ; chaque envoi coûte 1 unité du quota « Video Uploads » (séparé depuis le 1er juin 2026).
  - TikTok officiel : avant l'audit, publication en SELF_ONLY sur compte privé, 5 utilisateurs par 24 h. Zernio (2 comptes gratuits) publie en public via son app TikTok Business ; c'est le choix recommandé.
  - Instagram : compte professionnel obligatoire ; plafond de 24 h lu via `content_publishing_limit`.
- Jetons jamais affichés ni journalisés.

## Phases

1. Menu « + Nouveau » (en-tête + palette).
2. Moteur : catalogue, runs, inventaire, séance des accès, « À faire par toi », script agent.
3. File « À valider » (livrée).
4. Catalogue (livré) : « Publier sur les stores » et « Vidéos courtes », remplacés en phase 6, esquisses (site vitrine, boutique, newsletter, support client, SEO, open source), couvertures WebP, textes es/de.
5. Catalogue complet (livré) : les six esquisses deviennent des playbooks complets (détail et conseils par étape, couloirs, réglages, prérequis, agent dédié, automatisations : ventes de la semaine, prochain numéro de newsletter, tri du support trois fois par jour, bilan SEO mensuel, tri des issues), couvertures définitives (scènes produit). Le niveau `skeleton` reste accepté pour de futurs playbooks, aucun n'est livré ; un test exige que chaque playbook livré soit complet et que chaque combinaison de réglages donne un plan enchaîné.
6. Découpage et audits (livré) : « Publier sur l'App Store » et « Publier sur Google Play » (une boutique par playbook) ; un playbook vidéo par plateforme (YouTube Shorts, TikTok, Instagram Reels) avec méthode officielle ou Zernio, style écran / motion design 2D (Remotion) / 3D (Blender, contrôle de la machine) et estimation de jetons et d'abonnement par vidéo ; « Audit de sécurité » (secrets, dépendances, OWASP, config web et mobile, rotation, garde-fous, mensuel) et « Audit de performance » (Lighthouse, Core Web Vitals terrain, serveur, démarrage de l'app, budget, hebdomadaire). Interface téléphone : logos des services (Simple Icons, CC0), filtres sur une ligne défilante, couvertures réduites, note collée sous « Appliquer », bouton « À valider » compact.
7. Lien playbooks ↔ skills (livré) : les deux restent séparés (skill = savoir-faire réutilisable, playbook = objectif suivi sur un projet) ; chaque fiche renvoie à l'autre, avec une phrase d'explication (fr/en/es/de). Recherche du skill : global, moteurs, comptes, puis le projet choisi ; retour à la même fiche de playbook.
