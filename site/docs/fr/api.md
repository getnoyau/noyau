# API et MCP

Noyau peut être piloté depuis d'autres outils : Claude Code ou Codex sur un autre ordinateur, un script, une tâche de CI. Ils se connectent avec un jeton d'API personnel, par le serveur MCP ou par la commande `noyau thread`. L'API de modèles compatible OpenAI est décrite dans [Passerelle de modèles](gateway.md).

## Créer un jeton

Ouvrez Réglages > Accès API et MCP, puis « Nouveau jeton ». Un jeton par client extérieur (Claude Code, Codex, script, CI) : il agit comme votre profil, dans la portée choisie, et n'est affiché qu'une fois.

| Champ | Choix |
|---|---|
| Client | Un nom pour le client extérieur, par exemple « Claude Code du portable » |
| Portée | Lecture, Agents supervisés ou Complet |
| Validité | 30 jours, 90 jours, 1 an ou Sans expiration |

Cliquez sur « Créer le jeton ». « Copiez-le maintenant : Noyau n'en garde qu'une empreinte et ne pourra plus l'afficher. » Confirmez avec « J'ai copié le jeton ».

Choisissez la plus petite portée qui suffit. « Révoquer » coupe son accès aussitôt. Supprimer un compte révoque tous ses jetons.

## Portées

| Portée | Ce qu'elle permet |
|---|---|
| Lecture | Lire les fils, tâches, projets et l'usage. Ne lance rien. |
| Agents supervisés | Lancer et piloter des fils qui demandent l'autorisation avant d'agir, gérer les tâches. |
| Complet | Piloter aussi des fils autonomes et mettre la machine en veille. |

Aucune portée ne donne accès au terminal, aux routes de connexion et de comptes, ni à l'administration. Un outil au-dessus de la portée du jeton n'est même pas présenté au client.

En plus du MCP, un jeton s'utilise comme en-tête `Authorization: Bearer` sur une liste fixe de routes HTTP de Noyau (fils, tâches, notes, projets, usage, événements du calendrier, état de la machine), avec les mêmes règles de portée. Toute autre route le refuse.

## Brancher un client MCP

Le point d'accès MCP est `/api/mcp` sur votre adresse Noyau, en Streamable HTTP, avec le jeton en en-tête Bearer. Le panneau « Brancher un client » de la même section donne chaque extrait avec votre adresse ; tant que le nouveau jeton est affiché, il y figure aussi.

Claude Code :

```bash
claude mcp add --transport http noyau https://noyau.example.com/api/mcp --header "Authorization: Bearer $NOYAU_TOKEN"
```

Codex (`~/.codex/config.toml`), avec le jeton dans la variable d'environnement `NOYAU_TOKEN` :

```toml
[mcp_servers.noyau]
url = "https://noyau.example.com/api/mcp"
bearer_token_env_var = "NOYAU_TOKEN"
```

## Outils MCP

| Outil | Portée | Rôle |
|---|---|---|
| `overview`, `system_status` | Lecture | État global, ressources de la machine |
| `thread_list`, `thread_read`, `thread_wait` | Lecture | Lister, lire et attendre la fin d'un tour d'un fil |
| `inbox` | Lecture | Ce qui vous attend : questions, plans à valider, limites atteintes |
| `todos_list`, `projects_list`, `calendar` | Lecture | Tâches, projets, événements à venir |
| `notes_search`, `note_read` | Lecture | Notes du carnet de projet (les notes personnelles restent invisibles) |
| `usage` | Lecture | Tokens par modèle et coût API équivalent |
| `thread_launch`, `thread_send`, `thread_stop` | Agents supervisés | Lancer un agent, lui écrire, l'arrêter |
| `todo_create`, `todo_update`, `todo_comment` | Agents supervisés | Ajouter, modifier ou commenter une tâche |
| `note_write` | Agents supervisés | Créer ou modifier une note de projet |
| `say` | Agents supervisés | Prononcer une phrase sur la machine Noyau |
| `power` | Complet | Mettre la machine en veille ou la réveiller (profil principal seulement) |

Les fils se désignent par nom, alias ou identifiant. L'enchaînement habituel est `thread_launch` ou `thread_send`, puis `thread_wait` avec la valeur `after` renvoyée. Les plugins et vos runners en ligne peuvent ajouter leurs propres outils.

## La commande `noyau thread`

`noyau thread` lance et pilote des fils depuis un terminal ou un script.

| Commande | Effet |
|---|---|
| `start [dossier\|projet] "consigne"` | Lance un fil. `-` lit la consigne sur l'entrée standard |
| `send <fil> "message"` | Écrit à un fil existant |
| `show <fil>` | Derniers messages et état |
| `wait <fil> [--after n]` | Attend la fin du tour en cours |
| `list [--project p]` | Fils du profil |
| `stop <fil>` | Arrête un fil |

| Option | Effet |
|---|---|
| `--wait` | Attend la réponse. Codes de sortie : 0 terminé, 1 échec, arrêt ou délai dépassé, 2 en attente de votre réponse |
| `--json` | Sortie JSON, pour les scripts |
| `--timeout <s>` | Attente maximale avec `--wait` (1800 par défaut) |
| `--assistant <id>` | `claude` (par défaut), `codex`, `antigravity`... (alias `--provider`) |
| `--name`, `--model` | Nom du fil, modèle |
| `--worktree` | Dossier Git séparé sur une branche dédiée |
| `--supervised` | Le fil demande avant d'agir |

Sur la machine Noyau, la commande lit la clé d'accès locale dans le dossier de données. Depuis une autre machine, définissez les deux variables :

```bash
export NOYAU_URL=https://noyau.example.com
export NOYAU_TOKEN=<jeton>
noyau thread start MonProjet "Résume les changements du jour" --wait
```

Gardez les jetons dans des variables d'environnement ou un gestionnaire de secrets, jamais dans un dépôt Git, et révoquez un jeton dès qu'un appareil est perdu.

## Pages liées

- [Passerelle de modèles](gateway.md)
- [Accès à distance](remote-access.md)
- [Sécurité multi-utilisateurs](securite-multi-utilisateurs.md)
