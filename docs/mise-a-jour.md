# Administrer > Mise à jour

Noyau prévient l'administrateur d'une nouvelle version et l'installe en un clic, sur l'étiquette exacte de la release GitHub. Les membres ne voient rien et ne peuvent rien lancer.

## Vérification des nouvelles versions

| Point | Comportement |
|---|---|
| Source | API GitHub `releases/latest` du dépôt officiel (`getnoyau/noyau`), ou la liste des releases sur le canal bêta |
| Fréquence | 30 s après le démarrage, puis toutes les 6 h ; « Vérifier maintenant » force une lecture |
| Cache | `.data/update/check.json` ; en cas d'erreur réseau ou de limite GitHub, la dernière version connue est gardée |
| Requête | En-têtes `accept`, `user-agent: noyau-update-check`, `x-github-api-version` seulement ; rien sur l'instance (ni version, ni adresse, ni identifiant) |
| Ignorés | Brouillons ; préversions sauf canal bêta |
| Version | Étiquette semver (`v1.2.3` ou `1.2.3`) ; une préversion passe après sa version finale |

Réglages :

| Réglage | Où |
|---|---|
| Couper la vérification | Administration > Mise à jour, ou `NOYAU_UPDATE_CHECK=0` dans l'environnement du serveur (prioritaire, non réactivable depuis l'interface) |
| Canal stable ou bêta | Administration > Mise à jour |
| Autre dépôt (fork) | `NOYAU_UPDATE_REPO=compte/depot` (ou l'URL GitHub du dépôt) |

## Ce que voit l'administrateur

- Une pastille sur l'entrée Administration : pied de la barre latérale, menu du compte, « Plus » sur téléphone, et l'entrée « Mise à jour » des sections.
- Un bandeau « Noyau X.Y disponible » en haut de la vue d'ensemble.
- Dans la section Mise à jour : notes de version en markdown (sans HTML ni images), lien vers la release GitHub, bouton « Mettre à jour vers X.Y ».

Les routes `/api/admin/update/*` répondent 403 à un membre, à un jeton d'API et à une session d'agent. L'interface ne les appelle que pour un administrateur.

## Mise à jour en un clic

1. Reconfirmation : mot de passe du compte ou clé d'accès (passkey). Cinq échecs bloquent un moment.
2. Avertissement si des agents travaillent : le redémarrage coupe leur réponse en cours.
3. Un processus détaché (`apps/server/update-runner.mjs`) fait le travail, avec sa progression dans `.data/update/status.json`, que l'écran lit en direct.

| Étape | Détail | Échec |
|---|---|---|
| Vérifications | Version plus récente (pas de retour en arrière), dépôt git, arbre local non modifié, données hors du dossier de l'application, service installé, 1,5 Go libres | Rien ne change |
| Récupération | `git fetch --tags origin`, commit de l'étiquette, `package.json` de l'étiquette à la version annoncée | Rien ne change |
| Signature | Voir plus bas | Rien ne change |
| Sauvegarde | Copie de `.data` dans `.data/backups/update-<version>-<date>`, sans uploads, fichiers de projets, captures ni fichiers de plus de 5 Mo ; abandon au-delà de 1 Go ; 3 sauvegardes gardées | Rien ne change |
| Copie | Clone de l'étiquette dans `<app>.next`, à côté de l'application | Dossier retiré |
| Dépendances, construction | `npm ci` puis `npm run build` dans `<app>.next` | Dossier retiré |
| Bascule | `<app>` devient `<app>.previous`, `<app>.next` devient `<app>` (renommages) | Retour arrière |
| Redémarrage | `systemctl --user restart noyau` ou `launchctl kickstart -k` | Retour arrière |
| Santé | `/version.json` doit annoncer la nouvelle version dans les 2 minutes | Retour arrière |

Retour arrière : l'application ratée passe en `<app>.failed`, `<app>.previous` reprend sa place, le service redémarre et doit répondre avec l'ancienne version. Le journal d'administration note `update.start`, puis `update.done`, `update.failed` (rien n'a changé) ou `update.rollback`. Le détail est dans `.data/update/update.log`.

## Signature de l'étiquette

- Si le dépôt livre des clés de confiance dans `release-keys/` (voir [release-keys/README.md](../release-keys/README.md)), l'étiquette doit passer `git verify-tag` avec l'une d'elles. Les clés lues sont celles de la version installée, pas celles de la version téléchargée.
- Sinon, le commit de l'étiquette doit être celui que l'API GitHub annonce pour cette étiquette. Sans commit annoncé, la mise à jour est refusée.

## Installations sans mise à jour en place

| Installation | Affiché | Commande |
|---|---|---|
| Docker | Mettre le clone à jour et reconstruire l'image (dans le dossier du clone) | `git pull --ff-only && docker compose up -d --build` |
| npx | Arrêter puis relancer la même commande : npx reprend la dernière version | `npx github:getnoyau/noyau start` |
| Dossier sans git (copie, binaire) | Réinstaller avec l'installeur, qui pose un clone git | `curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh \| sh` (PowerShell : `irm …/install.ps1 \| iex`) |
| Clone d'un autre dépôt | Pas de mise à jour en place (clone de développement) | — |
| Données dans le dossier de l'application | Déplacer les données (`NOYAU_DATA_DIR`) d'abord | — |
| Sans service | Lancer la mise à jour dans un terminal | `noyau update` |

## En ligne de commande

`noyau update` suit la même logique (même code, `apps/server/release-update.js`) : dernière release, signature ou commit, sauvegarde, construction à côté, bascule, redémarrage du service s'il est installé, contrôle de santé et retour arrière.

| Commande | Effet |
|---|---|
| `noyau update` | Dernière release stable |
| `noyau update --beta` | Accepte aussi les préversions |
| `noyau update --main` | Ancien comportement : suit la branche principale (`git pull`) |

## Application des stores

L'app iPhone et Android des stores se met à jour par le store, pas avec le serveur. Le serveur publie la version d'app minimale qu'il accepte (`minApp` dans `/version.json`) et l'app connaît la version de serveur minimale qu'elle attend : chacune affiche un bandeau quand l'autre est trop ancienne. Règles : `docs/store/release.md`.
