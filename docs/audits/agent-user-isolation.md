# Agents sous un utilisateur Unix séparé

Statut : livré, désactivé par défaut. Activation : `sudo <noyau>/scripts/enable-agent-user.sh`, puis redémarrage de Noyau. Retour arrière : `--disable`.

## Menace

Un agent (Claude, Codex, OpenCode…) exécute du code arbitraire : prompt injecté par un dépôt, une page web ou une dépendance. Sous l'utilisateur de Noyau, il lit tout ce que Noyau lit :

| Cible | Exemple |
|---|---|
| Données de Noyau | `<data>/access-token`, coffre, `git-accounts/` (jetons chiffrés et leur clé), sessions de connexion, profils |
| Autres profils | projets privés, fichiers, conversations d'un autre compte |
| Processus de Noyau | `/proc/<pid>/environ` du serveur et des git qu'il lance (jetons de forge) |
| Code de Noyau | modifier `server/` pour s'exécuter avec ses droits au prochain redémarrage |

Hors champ : root local, noyau Linux, réseau (un agent garde l'accès réseau), agents d'un même utilisateur entre eux.

## Deux couches

1. **Toujours active, sans root.**
   - Les jetons de forge ne passent jamais dans l'environnement ni les arguments d'un processus. Ils sont écrits dans un gitconfig temporaire 0600 (`<data>/git-providers/mirrors-auth/`, dossier 0700), donné par `GIT_CONFIG_GLOBAL`, puis supprimé.
   - Les agents ne reçoivent plus l'environnement de Noyau, seulement une liste autorisée (`server/agent-env.js`) : identité, langue, proxy, CA, chaînes d'outils, clés de moteur. `NOYAU_*`, `npm_config_*`, `NODE_OPTIONS`, `LD_*` et `DYLD_*` ne passent jamais.
   - Chaque client tmux reçoit cet environnement filtré, car un serveur tmux copie celui du client qui le démarre. Au premier contact, Noyau retire d'un serveur déjà lancé ce qui n'est pas autorisé (`show-environment -g`, puis `set-environment -gu`).
2. **Opt-in, root une fois : utilisateur `noyau-agent`.** Les agents et les commandes de projet tournent sous un utilisateur système sans mot de passe ni sudo.

## Accès de `noyau-agent`

| Autorisé | Droit |
|---|---|
| Dossiers de projets (`NOYAU_WORKSPACE_ROOT`) | lecture-écriture (ACL + ACL par défaut, partagées avec Noyau) |
| Comptes de moteurs gérés par Noyau (`~/.local/share/noyau/{claude,codex,engine}-accounts`) | lecture-écriture |
| `<data>/` `launch`, `acp`, `sandbox-homes`, `sandbox-accounts`, `scratch` | lecture-écriture |
| `<data>/` `agent-settings`, `engine-privacy`, `uploads`, `agent-skills`, `opencode`, `git-providers/mirrors` | lecture |
| Code de Noyau (hooks, scripts `noyau-*.mjs`), outils (`~/.nvm`, `~/.local/bin`…) | lecture |
| Fichiers partagés, autres agents, mémoire | par l'API, avec le jeton propre à l'agent (`NOYAU_AGENT_TOKEN`) |

Refusé : le reste de `<data>/` (clés, coffre, `access-token`, `git-accounts`, profils, sessions), `.env*` du code de Noyau, le reste du home de Noyau (traversée `x` seulement, pas de listage), `/proc` des processus de Noyau (autre uid).

## Choix techniques

- **tmux.** Un serveur tmux appartient à `noyau-agent`, socket `/run/noyau-agent/tmux.sock`. Il est maintenu par le service système `noyau-agent.service`, qui lance `server/agent-runner.mjs`.
  - Noyau s'y connecte avec `tmux -S`. tmux ≥ 3.3 l'y autorise par `server-access -a <noyau>`, et une ACL `u:<noyau>:rw` sur le socket complète l'autorisation.
  - Les panneaux, donc les agents, héritent de l'uid du serveur.
  - Option écartée : `sudo -u` à chaque lancement. Il faut une règle sudoers, et l'environnement comme le TTY se transmettent mal.
  - Option écartée : un serveur tmux par agent. C'est plus lourd, et l'attachement change.
  - La solution retenue ne demande aucun sudo à l'exécution, et Noyau lit et écrit le terminal comme avant (capture, send-keys, attach par pty).
- **Commandes de projet.** git, scripts npm, aperçus, préparation des worktrees, `gh` : un dépôt modifiable par un agent peut porter des hooks, un fsmonitor, des filtres ou des scripts. Ces commandes passent donc par le socket `/run/noyau-agent/runner.sock` et s'exécutent sous `noyau-agent` (`server/project-exec.js`).
  - Protocole JSON ligne par ligne, v1.
  - Les variables d'environnement passent par la même liste autorisée.
  - Si la connexion tombe, le runner tue le groupe de processus.
  - Seuls Noyau (ACL) et `noyau-agent` peuvent ouvrir le socket : dossier `/run/noyau-agent` 0750, socket 0600 + ACL.
- **Permissions de dossiers : ACL nommées, sans groupe partagé.**
  - Mettre Noyau dans un groupe ouvrirait tout ce qui est `g+r`.
  - Les ACL par défaut donnent à chaque nouveau fichier les deux utilisateurs, sans dépendre de l'umask.
  - Limite : le masque ACL suit les bits de groupe du mode de création. Noyau crée donc les fichiers destinés aux agents en 0640/0750 (au lieu de 0600/0700) quand l'isolation est active.
  - Le runner et Noyau élargissent toutes les 15 s, jusqu'à 2 niveaux, les fichiers 0600 que crée une CLI (`.credentials.json`), seulement là où une ACL par défaut existe (`shareOwnFiles`).
- **Git fait par Noyau.**
  - Les commandes dans le dossier du projet (status, diff, commit, clone depuis le miroir) passent par le runner.
  - Le dialogue avec la forge (fetch/push du miroir nu, jeton) reste sous Noyau, dans `<data>/git-providers/mirrors` que l'agent ne peut que lire. Le jeton ne quitte jamais Noyau.
  - Le fetch du dépôt du projet vers le miroir tourne sous Noyau, avec `core.hooksPath=/dev/null` et `safe.directory`.
  - L'agent a `safe.directory=*` et l'identité git de Noyau dans `~noyau-agent/.gitconfig`.
- **Connexions des CLI.** Les comptes Claude, Codex et autres gérés par Noyau (dossiers `CLAUDE_CONFIG_DIR`/`CODEX_HOME`) sont partagés : une connexion faite depuis Noyau sert aux agents.
  - `~/.claude` et `~/.codex` de l'utilisateur de Noyau ne le sont pas. Il faut se connecter une fois par un compte géré, ou en tant que `noyau-agent`.
  - `gh` demande `gh auth login` sous `noyau-agent`, sauf si les PR passent par un compte Git connecté.
- **Membres.** Le bac à sable bwrap des membres masque aussi `/var/lib/noyau-agent` et `/run/noyau-agent` : un membre ne peut pas parler au runner.
- **Échec fermé.** Une configuration `/etc/noyau/agent-user.json` illisible ou invalide bloque le lancement des agents. Noyau ne retombe pas en silence sous son propre utilisateur. `NOYAU_AGENT_USER=0` force l'ancien mode.

## Activation, migration, retour

| Étape | Effet |
|---|---|
| `sudo scripts/enable-agent-user.sh [--dry-run]` | crée `noyau-agent`, pose les ACL, écrit `/etc/noyau/agent-user.json` et `noyau-agent.service`, démarre le service. Idempotent ; relancer répare. |
| Redémarrer Noyau | Noyau lit la configuration : nouveaux agents sous `noyau-agent`. Statut : Réglages > Administration > Sécurité. |
| Agents déjà ouverts | restent dans l'ancien serveur tmux (sous Noyau) jusqu'à leur relance ; ensuite `sudo -u <noyau> tmux kill-server`. |
| `--disable` | retire service et configuration ; au redémarrage, retour au mode habituel. Utilisateur et ACL restent. |
| `--disable --purge` | rend à Noyau les fichiers créés par l'agent, retire les ACL et supprime l'utilisateur. |
| `install.sh --agent-user` | même chose à l'installation (Linux, sudo). |

Le dossier de code de Noyau reste en lecture seule pour les agents même s'il est dans les projets, sauf `--noyau-root-writable` (déconseillé). Le script refuse un `<data>` placé dans les projets hors du code de Noyau.

## Vérification

- Tests unitaires :
  - `agent-env`, `agent-runner` (vrai runner sur socket : sortie, codes, ENOENT, maxBuffer, timeout, kill du groupe, connexion coupée) ;
  - `agent-user`, `tmux-env`, `agent-context`, `git-remote` (jeton absent de l'env et des arguments, fichier 0600 supprimé).
- Conteneur jetable (debian, tmux 3.3a), en root réel :
  - dry-run sans effet ;
  - activation, puis seconde activation idempotente ;
  - accès autorisés et refusés de `noyau-agent` ;
  - runner joint par l'utilisateur de Noyau, refusé à `nobody` ;
  - panneau tmux sous `noyau-agent` piloté par Noyau, `TmuxController` et `agentUserStatus` réels ;
  - `/proc/<pid>/environ` de Noyau illisible, élargissement des fichiers 0600 ;
  - `--disable --purge`.
  - Sans systemd : le runner est lancé avec la ligne `ExecStart` de l'unité.

## Risques résiduels

- **Un seul utilisateur pour tous les agents.** Les agents de profils différents partagent leurs accès (projets, `uploads`, comptes de moteurs). Les membres restent dans bwrap.
- **Fichiers lisibles par tous.** Un fichier `o+r` du home de Noyau reste lisible si l'agent en connaît le chemin (traversée `x` sur le home).
- **Fetch du projet vers le miroir.** Il tourne sous Noyau dans un dépôt modifiable par l'agent, mais sans hooks.
- **Fichiers `.env` du coffre.** Noyau les écrit en 0600 dans les projets : l'agent ne peut pas les lire. Il faut un 0640 explicite si un agent en a besoin.
- **`claude auth status` et les connexions.** Ils tournent sous Noyau sur un dossier de compte modifiable par l'agent.
- **Délai de 15 s.** Un fichier 0600 créé par une CLI reste jusqu'à 15 s illisible pour l'autre utilisateur.
- **Scripts de projet.** Les dev servers lancés par Noyau s'arrêtent quand Noyau redémarre (connexion au runner coupée).
- **Réseau.** Inchangé : un agent atteint l'API locale de Noyau avec son propre jeton, comme avant.
- **Cette machine.** `<data>` et le code de Noyau sont dans le dossier des projets. Ils restent fermés en écriture, mais une copie de production hors des projets serait plus propre.
