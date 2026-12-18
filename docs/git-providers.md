# Dépôts Git connectés (GitHub, GitHub Enterprise, GitLab)

Chaque profil peut connecter ses propres comptes GitHub et GitLab dans **Réglages > Accès > Dépôts Git**. Ces comptes permettent de cloner un dépôt pour créer un projet, de pousser une branche, d'ouvrir une PR ou une MR, de lire la CI et les commentaires de revue, et de renvoyer les échecs à l'agent.

## Fonctions

| Fonction | Où | Détail |
| --- | --- | --- |
| Connecter un compte | Réglages > Dépôts Git | GitHub : jeton fine-grained ; adresse facultative d'un serveur GitHub Enterprise (API `<serveur>/api/v3` et `<serveur>/api/graphql`, clone depuis ce serveur ; vide = github.com). GitLab : jeton d'accès personnel (portée `api`) et adresse du serveur. Le jeton est vérifié par `GET /user` avant d'être enregistré. |
| Créer un projet depuis un dépôt | Nouveau projet > « Depuis un dépôt » | Liste paginée avec recherche, choix de la branche (défaut et protégées signalées), clone côté serveur dans un nouveau dossier de projet vide (jamais un dossier existant, même pour un administrateur). |
| Pousser, ouvrir une PR ou une MR | Panneau Git > Envoyer | La MR GitLab est ouverte en brouillon (`Draft:`). Un push vers la branche par défaut ou une branche protégée est refusé (403 `protected-branch`). |
| CI, commentaires, contrôles en échec | Panneau Git > PR | Statut des pipelines ou checks, fils de revue non résolus, fin des journaux des jobs en échec. |
| « Envoyer à l'agent » | Détail d'une PR ou MR | Envoie au fil, par le chemin d'envoi habituel, les contrôles en échec (avec la fin des journaux) et les commentaires non résolus, présentés comme des données citées et non comme des instructions. Message plafonné à 24 000 caractères. |
| Revue, commentaire, fusion, fermeture, « vu » | Détail d'une PR ou MR | Mêmes écrans que le chemin `gh`, avec le jeton du propriétaire. Fusion refusée (409) si de nouveaux commits sont arrivés depuis la relecture ; lignes `Co-Authored-By` et « Generated with » retirées du message si l'option est cochée. |
| Surveiller | Panneau Git > PR, ou case « Surveiller » à l'envoi | Le serveur sonde la PR ou MR avec le jeton du propriétaire (toutes les 2 minutes) et réveille l'agent sur échec de CI, conflit ou nouveau retour. Le message reprend le format cité de « Envoyer à l'agent ». |

Le chemin `gh` existant (projets GitHub sans compte connecté) ne change pas.

### Ce que chaque forge permet

| Action | GitHub | GitLab |
| --- | --- | --- |
| Approuver, commenter, commentaires de ligne | Oui (pas d'approbation de sa propre PR) | Oui |
| Demander des changements | Oui | Non : absent de l'API (501 `provider-unsupported`) |
| Méthodes de fusion | Celles autorisées par le dépôt (squash, merge, rebase) | Squash ou fusion selon `squash_option` ; la fusion suit la méthode du projet, pas de rebase |
| Fusion automatique | Si activée sur le dépôt | « Quand le pipeline réussit » |
| Marquer un fichier « vu » | Oui | Non : absent de l'API (501) |
| Fermer, rouvrir, brouillon, relecteurs, relancer la CI | Oui | Oui (brouillon par le préfixe `Draft:`, relance du pipeline de tête) |

L'interface lit ces capacités dans le détail de la PR (`can`) et dit ce qui manque.

## Revue « @noyau » des pull requests GitHub

| Élément | Détail |
| --- | --- |
| Déclencheur | Commentaire contenant `@noyau` (hors citation et code) sur une PR d'un dépôt relié au projet par un compte GitHub connecté, ou bouton « Review this PR » de l'onglet Guide. |
| Webhook | `POST /api/webhooks/github`, événement `issue_comment`, corps brut signé `X-Hub-Signature-256` avec le secret du projet (scellé dans `<dataDir>/pr-reviews/`, clé `secret.key` 0600). Dépôt inconnu et mauvaise signature répondent pareil (401). |
| Qui peut | `author_association` OWNER, MEMBER ou COLLABORATOR, puis permission API `admin`, `maintain` ou `write`. Les bots sont ignorés. |
| Limites | 20 demandes par heure et par projet, 1 par minute et par PR ; livraisons rejouées (`X-GitHub-Delivery`) ignorées. |
| Idempotence | Une revue par commit de tête ; un échec peut être relancé sur le même commit. |
| Revue | Moteur des comptes du propriétaire du compte GitHub (réglage : n'importe lequel avec du quota, ou Claude, Codex, Antigravity), sans outils ni accès au projet. Jugée au regard de la description de la PR et de la tâche Noyau liée. Chaque constat donne fichier et ligne ; sinon il est listé à part, « à vérifier ». Cinq nits au plus. Publiée en une revue `COMMENT` : constats sur une ligne modifiée en commentaires de ligne, les autres dans le résumé. |
| Règles du dépôt | `REVIEW.md` à la racine, lu sur la branche de base (`refs/heads/<base>`) : une PR ne peut pas changer les règles qui la jugent, et la revue le dit quand la PR modifie ce fichier. Absent : règles par défaut, style ignoré. Illisible : règles par défaut, signalé dans la revue. 20 000 caractères au plus. |
| Réglage | Réglages des tâches du projet, visible et modifiable seulement par le propriétaire du compte GitHub du projet (`/api/projects/:id/pr-review`). |

## Bugs qui reviennent

Réglages du projet > « Bugs that come back » (`apps/server/bug-patterns.js`, propriétaire seulement, jamais un agent ni un jeton d'API).

| Élément | Détail |
| --- | --- |
| Lancement | « Find patterns now », ou case « Every 14 days ». Une automatisation par projet (`[Noyau bug-pattern pass]` en tête de consigne), visible et modifiable dans Réglages > Automatisations. |
| Agent | Claude, nouveau fil dans le projet, accès complet sous le préréglage du projet (mode auto et règles de refus). |
| Travail | Les 50 dernières PR fusionnées via `gh` (commentaires de revue, correctifs, reverts), sinon les 50 derniers commits de la branche par défaut. Problèmes vus au moins deux fois, pas déjà couverts par la CI, un test, une règle de lint ou `REVIEW.md`. |
| Résultat | Un rapport dans le fil : problème, PR ou commits concernés, et une proposition (test, règle de lint ou ligne de `REVIEW.md`). Aucune modification, aucun commit, aucun commentaire GitHub. |

## Sécurité

- **Stockage** : jetons chiffrés en AES-256-GCM (`apps/server/secret-box.js`) dans `<dataDir>/git-accounts/accounts.json`. La clé est dans `secret.key` (mode 600), à côté. Le JSON ne contient jamais le jeton en clair.
- **Réponses** : après l'enregistrement, l'API ne renvoie que l'indice masqué (`••••` suivi des 4 derniers caractères), l'identifiant, l'hôte et le login.
- **Cloisonnement** : les comptes appartiennent au profil qui les a créés. Un autre profil, administrateur compris, reçoit 404. Les jetons d'agent et d'API reçoivent 401 sur `/api/git-accounts`, et les routes sont réservées aux humains.
- **Projets partagés** : seul le propriétaire du compte l'utilise. Un membre voit l'état local, mais push, PR, CI, retours, revue, fusion et fermeture renvoient 403 `provider-owner`, sans appel à la forge.
- **Transport du jeton** : clone, fetch et push passent par un miroir nu `<dataDir>/git-providers/mirrors/<projectId>.git`. Le jeton ne vit que dans un fichier de configuration git temporaire (0600, dossier 0700 sous `<dataDir>/git-providers/mirrors-auth`), passé par `GIT_CONFIG_GLOBAL` à la commande qui joint la forge et supprimé juste après. Il n'apparaît ni dans l'environnement ni dans les arguments d'aucun processus, ni dans `.git/config`, ni dans l'URL du remote, ni dans les arguments visibles par `ps`, ni dans les journaux, ni dans l'environnement des sessions d'agent. Le remote du projet pointe vers le miroir local.
- **Entrées** : chemins de dépôt et noms de branche validés (pas de `..`, pas de `-` en tête, caractères restreints). Les URL avec identifiants intégrés sont refusées.
- **SSRF** : l'adresse GitLab ou GitHub Enterprise doit être en `https` (`http` seulement pour `localhost`). Les hôtes privés, loopback et link-local sont refusés après résolution DNS, et les redirections ne sont pas suivies.
- **Limitation** : 6 validations de jeton par minute et par profil.
- **Surveillance** :
  - seul le propriétaire du compte l'active (403 `provider-owner` sinon) ;
  - un même échec (même commit, mêmes jobs), un même conflit ou un même commentaire ne réveille qu'une fois, même après arrêt et reprise ;
  - en cas d'erreur, attente exponentielle (jusqu'à 30 min) ;
  - sur limite d'appels (429, ou 403 avec `Retry-After`), attente du délai demandé par la forge, sans compter comme échec ;
  - arrêt à la fusion, à la fermeture, après 8 échecs de lecture ou si le compte est déconnecté ;
  - les corps de commentaires relevés restent côté serveur : la liste des liens ne renvoie que l'état et la CI.

### Option d'administration

| Variable | Effet |
| --- | --- |
| `NOYAU_GIT_ALLOW_PRIVATE_HOSTS=1` | Autorise une instance GitLab ou GitHub Enterprise sur le réseau local (IP privées). Désactivée par défaut. |

### Risques résiduels

- **DNS rebinding** : l'hôte est vérifié à la résolution, puis git et `fetch` résolvent de nouveau. Un DNS hostile peut changer de réponse entre les deux.
- **Fichier d'authentification temporaire** : pendant une commande vers la forge, le jeton est sur disque dans un fichier 0600 de l'utilisateur de Noyau. Un agent qui tourne sous le même utilisateur peut le lire pendant cette fenêtre. Avec l'utilisateur séparé pour les agents (`docs/audits/agent-user-isolation.md`), il ne le peut plus.
