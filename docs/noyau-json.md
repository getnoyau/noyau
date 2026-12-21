# noyau.json : configuration projet versionnée

Fichier à la racine du projet, commité avec le code. `t3.json` est lu en repli, avec les clés plates de T3 (`defaultThreadEnvMode`, `worktreeSubmodules`, `worktreeSparsePatternsPath`, `ignoreRepositories`, `worktreeLayout`, `iconPath`) : un projet T3 marche sans conversion.

Réglages : fiche du projet → « Worktrees, scripts et dépôts (noyau.json) ». Le bouton « Créer noyau.json » propose un squelette tiré de `package.json`.

## Exemple

```json
{
  "defaultWorktree": true,
  "icon": "public/favicon.svg",
  "worktrees": {
    "branchPrefix": "agent/",
    "branchNaming": "semantic",
    "folderName": "{repo}-{slug}",
    "submodules": "recursive",
    "sparsePatternsPath": ".noyau/sparse.txt",
    "copyFiles": [".env.local"],
    "linkFiles": ["node_modules"],
    "layout": { "create": "./scripts/wt-create.sh" }
  },
  "repositories": { "include": ["libs/shared"], "ignore": ["old"] },
  "autoPull": true,
  "scripts": [
    { "name": "Dev", "command": "npm run dev -- --port {port}", "icon": "play", "previewUrl": "http://localhost:{port}", "autoOpenPreview": true, "stopOnSettle": true, "shortcut": "mod+shift+d" },
    { "name": "Install", "command": "npm ci", "runOnWorktreeCreate": true, "async": false },
    { "name": "Tests", "command": "npm test", "icon": "test", "runOnSettle": true }
  ]
}
```

## Champs

| Clé | Défaut | Rôle |
|---|---|---|
| `defaultWorktree` | `false` | Chaque nouvel agent dans son propre worktree (interface, CLI, équipes). |
| `worktrees.branchPrefix` | `agent/` | Préfixe de branche. |
| `worktrees.branchNaming` | `prefix` | `semantic` : `feat/`, `fix/`, `refactor/`, `test/`, `docs/`, `perf/`, `chore/` selon la consigne. |
| `worktrees.folderName` | `{repo}-{slug}` | Doit contenir `{slug}` ; `{repo}`, `{project}` possibles. |
| `worktrees.submodules` | `recursive` | `recursive`, `top-level`, `none`. |
| `worktrees.sparsePatternsPath` | — | Fichier de motifs (syntaxe non-cone) dans le dépôt. |
| `worktrees.copyFiles` | `[]` | Copiés depuis le dossier principal (copie-sur-écriture si le système de fichiers le permet). |
| `worktrees.linkFiles` | `[]` | Liens symboliques vers le dossier principal. |
| `worktrees.layout` | — | Script `create` qui construit le worktree lui-même. Approbation requise. Noyau ne supprime jamais un worktree : utilisez `git worktree remove`. |
| `repositories.include` / `ignore` | `[]` | Multi-dépôts : ajout de dépôts plus profonds, exclusion. |
| `autoPull` | `false` | Fast-forward du dossier principal toutes les 5 min. |
| `scripts` | `[]` | Voir plus bas (50 max). |

`worktrees.location` est refusé dans le fichier : l'emplacement est propre à chaque machine et se règle dans le projet (vide = `.noyau-worktrees` à côté du dépôt).

## Héritage

Réglage du projet → défauts du serveur (profil principal, `PUT /api/project-defaults`) → noyau.json → défaut intégré. L'interface affiche la source de chaque valeur. Un script local de même `id` remplace celui du fichier.

## Scripts

| Clé | Rôle |
|---|---|
| `name`, `command`, `id`, `icon`, `cwd`, `env` | `icon` : play, test, lint, configure, build, debug. `cwd` relatif au projet. |
| `runOnWorktreeCreate` | Lancé à la création du worktree d'un agent. `async: false` : attendu, dans l'ordre, arrêt au premier échec (signalé à l'agent). |
| `runOnSettle` | Lancé en fin de tour, dans un worktree seulement. |
| `stopOnSettle` | Arrêté en fin de tour (serveur de dev). |
| `previewUrl`, `autoOpenPreview` | Lien d'aperçu ; lancé à la main (fiche, palette, raccourci), l'aperçu s'ouvre dès que le port répond. |
| `shortcut` | Raccourci global (`mod+shift+d`) ; aussi dans la palette de commandes (Scripts). |

Variables dans `command` et `previewUrl` : `{port}` (5400–5499, aussi `$PORT`), `{branch}`, `{worktree}`, `{project}`.

## Approbations

Toute commande du fichier qui part sans clic (`runOnWorktreeCreate`, `runOnSettle`, `worktrees.layout.create`) doit être approuvée une fois dans le projet. L'approbation porte sur l'empreinte de la commande exacte : si un commit la change, elle repasse en attente. Un agent (jeton maître) ne peut pas approuver : `403`. Les scripts locaux, écrits dans Noyau, n'en ont pas besoin.

## Script de layout

Reçoit `NOYAU_PROJECT_ROOT`, `NOYAU_WORKTREE_ROOT`, `NOYAU_WORKTREE_PROJECT_PATH`, `NOYAU_WORKTREE_BRANCH`, `NOYAU_WORKTREE_BASE`, `NOYAU_WORKTREE_REPOSITORIES` (et les mêmes en `T3_*`). Délai 10 min, un seul à la fois par projet, retour arrière en cas d'échec ; Noyau vérifie qu'un worktree git lié a bien été créé.

## Multi-dépôts

Dépôts trouvés au premier niveau (et un niveau sous les dossiers qui ne sont pas des dépôts), plus `include` et les dossiers externes du projet. Le worktree reproduit l'arborescence : un worktree par dépôt choisi, liens vers les autres fichiers. Au-delà de 8 dépôts, un agent ne reçoit que celui où il travaille, sauf choix explicite (`repositories` à la création).

## Pull automatique

Fast-forward seulement, jamais de merge. Sauté avec motif : HEAD détaché, autre branche que la branche par défaut, pas d'amont, modifications locales (fichiers non suivis compris), commits locaux, fetch en échec. Bouton « Puller maintenant » et `POST /api/projects/:id/pull`.

## CLI

`noyau-agent create --name x --prompt "…"` suit `defaultWorktree` ; `--worktree` force, `--no-worktree` / `--local` désactive.

## API

| Route | Rôle |
|---|---|
| `GET/PUT /api/projects/:id/setup` | Vue complète, réglages du projet. |
| `POST /api/projects/:id/setup/approve`, `/setup/init` | Approbation, création du squelette (humain seulement). |
| `GET /api/projects/:id/scripts`, `POST …/scripts/:scriptId/run` et `/stop` | Exécutions (`sessionId` optionnel). |
| `GET /api/project-scripts` | Scripts des projets visibles (palette, raccourcis). |
| `GET/PUT /api/project-defaults` | Défauts du serveur. |
