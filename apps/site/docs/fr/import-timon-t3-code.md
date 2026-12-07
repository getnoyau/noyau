# Passer de Timon ou T3 Code à Noyau

Noyau lit la configuration de Timon, T3 Code, Claude Code et Codex sur la machine où il tourne et la reprend en une fois. Rien n'est écrit avant que vous ayez coché ce qu'il faut importer.

## Lancer l'import

1. Ouvrez **Réglages → Importer depuis un autre outil** (administrateurs), ou la carte **Importer depuis un autre outil** à la fin du guide de démarrage.
2. Cliquez sur **Chercher mes outils**. Chaque outil trouvé indique ce qu'il contient et ce qui reste derrière.
3. Vérifiez la liste. Les nouveautés sont cochées ; ce qui existe déjà dans Noyau est grisé ; un nom déjà pris est importé sous un nouveau nom.
4. Cliquez sur **Importer**. Le bilan renvoie vers chaque projet, agent, serveur MCP, compétence et automatisation créés.

Relancer l'import ne crée rien en double : les projets se reconnaissent à leur dossier, les serveurs MCP à ce qu'ils lancent, les automatisations à leur consigne, les compétences à leur nom.

## Ce qui est importé

| Source | Dans Noyau |
|---|---|
| Projets Timon (`~/.timon/timon.db`) avec leur icône | Projets avec le même dossier et le même logo |
| Agents Timon (`agents/*/config.json`, `system-prompt.md`) | Agents avec le même moteur, modèle, dossier et consigne |
| Déclencheurs Timon qui lancent une tâche (cron ou webhook) | Automatisations |
| Serveurs MCP Timon (`mcp/*.json`) et compétences (`skills/*/SKILL.md`) | Serveurs MCP et compétences globales |
| Projets et fils T3 Code (`~/.t3/userdata/state.sqlite`) | Projets (avec favicon) et agents dans le worktree du fil |
| Tâches planifiées T3 Code (intervalle, heure fixe, une fois, webhook) | Automatisations, avec la même destination, le même worktree et les mêmes filtres |
| Serveurs MCP T3 Code (`settings.json`, globaux et par projet) | Serveurs MCP limités aux projets correspondants |
| Projets et serveurs MCP Claude Code (`~/.claude.json`), compétences | Projets, serveurs MCP, compétences globales |
| Projets et serveurs MCP Codex (`~/.codex/config.toml`), compétences et prompts | Projets, serveurs MCP, compétences globales |

Les agents ne sont jamais cochés d'office : chacun démarre une vraie session du moteur. Les automatisations importées démarrent en pause ; activez-les après vérification.

## Ce qui reste derrière

| Élément | Pourquoi |
|---|---|
| Clés d'API, jetons, coffre et valeurs de `secrets.env` | Jamais copiés. Leurs noms sont listés pour que vous les ajoutiez à nouveau dans Noyau. |
| Connexions aux moteurs (comptes Claude, Codex) | Reconnectez-vous dans **Réglages → Comptes et moteurs**. |
| URL et secrets des webhooks | Noyau donne à chaque automatisation webhook une nouvelle URL et un nouveau secret à coller chez l'émetteur. |
| Historique des conversations et missions | Aucun format commun : il reste dans l'ancien outil. |
| `CLAUDE.md`, `AGENTS.md`, `~/.claude/agents`, commandes, profils Codex | Les moteurs les lisent déjà ; Noyau lance les mêmes moteurs. |
| Raccourcis clavier, modèle par défaut, instructions globales et plugins Timon | Pas de réglage équivalent dans Noyau. |

Les valeurs secrètes ne quittent jamais leurs fichiers : l'import ne lit que les noms.
