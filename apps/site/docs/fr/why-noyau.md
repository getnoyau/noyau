# Pourquoi Noyau

Noyau fait tourner une équipe d'agents de code IA sur votre propre machine et vous permet de les piloter depuis n'importe quel appareil. Il lance les CLI d'agents pour lesquelles vous payez déjà (Claude Code, Codex, Gemini CLI, OpenCode et d'autres) et y ajoute ce dont une équipe a besoin : comptes et quotas, une mémoire par agent, des agents qui se parlent, des membres avec leur propre bac à sable, des plugins et une passerelle de modèles.

Cette page le compare aux outils auxquels on le confronte habituellement. Les faits proviennent du README et de la documentation de chaque projet en novembre 2026 ; les sources sont listées à la fin. « Non documenté » signifie que nous ne l'avons pas trouvé, pas que cela ne peut pas exister. Les corrections sont les bienvenues via une issue.

## En un coup d'œil

| | Noyau | Open WebUI | T3 Code | Claude Code seul |
|---|---|---|---|---|
| Ce que c'est | Centre de commande pour CLI d'agents | Chat auto-hébergé pour modèles, avec un terminal d'agents | Application qui pilote des CLI d'agents | L'agent d'Anthropic |
| Tourne sur votre machine | Oui | Oui | Oui | Oui (CLI, bureau) ; sessions cloud également disponibles |
| Utilise vos propres abonnements | Oui | CLI d'agents telles qu'installées ; surtout des clés API pour les modèles | Oui | Forfaits Claude ou API |
| Moteurs | Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, tout agent ACP, toute commande | Modèles Ollama et compatibles OpenAI ; agents Codex, Claude Code, Pi et ACP dans Open Terminal | Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, tout agent ACP | Modèles Claude uniquement |
| Changement automatique de compte au quota | Oui | Non documenté | Instances manuelles (`CLAUDE_CONFIG_DIR`) ; pas de bascule auto | Non documenté |
| Le même fil passe à un autre moteur | Oui, avec la mémoire de l'agent | Changement de modèle dans un chat | Oui, avec une passation d'historique budgétée | Entre modèles Claude uniquement |
| Agents qui s'envoient des messages et se délèguent du travail | Oui | Sous-agents lancés par un modèle | Oui (`delegate_task`, MCP) | Oui, équipes d'agents expérimentales |
| Serveur multi-utilisateur avec rôles et journal d'audit | Oui | Oui (rôles, groupes) | Politique d'administration par machine, liens invités | Forfaits Team et Enterprise |
| Bac à sable par membre pour les agents | Oui sous Linux (`bwrap`) ; en option pour vos propres agents | Conteneurs séparés par utilisateur (`Terminals`) sous licence Enterprise | Non : les projets ne sont pas des bacs à sable, et le mode par défaut est l'accès complet | Bash en bac à sable, conteneurs ou VM cloud |
| Plugins | Débutants | Oui (Tools, Functions, MCP) | Charge les plugins de Claude Code | Oui, avec des places de marché |
| API compatible OpenAI pour vos outils locaux | Oui, clés par utilisateur et règles de modèles | Oui | Non documenté (serveur MCP) | Non documenté |
| Worktree Git par agent | Oui | Non documenté | Oui | Oui |
| Téléphone | Application web (PWA) ; applications iOS et Android dans le dépôt | PWA | Applications iOS et Android | Application mobile Claude |
| Licence | AGPL-3.0, licence commerciale disponible | Open WebUI License (BSD-3 avec une clause de marque) | MIT | Propriétaire |

## Ce qui distingue Noyau

- **Les agents continuent de travailler quand un quota est épuisé.** Regroupez plusieurs comptes d'un même moteur ; quand l'un atteint sa fenêtre, Noyau déplace l'agent vers le suivant et il poursuit la même tâche. Quand il ne reste plus aucun compte, un clic déplace l'agent vers un autre moteur.
- **Une mémoire par agent, quel que soit le moteur.** La mémoire vit dans Noyau, pas dans la CLI, donc Codex relit ce que Claude a écrit. La démo montre exactement cela.
- **Conçu pour un foyer ou une petite équipe sur une seule machine.** Les membres ont leur propre connexion, leurs droits, leurs notes, leurs tâches et leurs fichiers. Sous Linux, leurs agents tournent dans un bac à sable avec leur propre dossier personnel, à l'écart de vos clés et de vos autres projets. Un journal d'audit enregistre qui a fait quoi.
- **Plus qu'une fenêtre de code.** Notes, tâches, calendrier, fichiers partagés et une carte des agents se trouvent à côté des agents, qui peuvent les lire et les modifier.
- **Vos modèles pour vos autres outils.** La passerelle `/v1` donne à chaque membre une clé pour les outils compatibles OpenAI (et le format Anthropic Messages), devant Ollama, vLLM, LiteLLM ou LM Studio.

## Là où les autres sont en avance

- **Open WebUI** est le choix mature pour discuter avec des modèles, avec un vaste écosystème de plugins et une grande communauté. Si vous voulez surtout une interface de chat pour des modèles locaux, commencez par là.
- **T3 Code** propose des applications natives soignées et des passations portables entre fournisseurs, et garde un périmètre restreint avec gestion manuelle de plusieurs instances (`CLAUDE_CONFIG_DIR`). Noyau ajoute la gestion configurable de plusieurs comptes et la bascule entre moteurs avec mémoire partagée.
- **Claude Code** est l'agent de référence pour les modèles Claude, avec des sessions cloud officielles, des plugins et une administration pour les entreprises. Noyau le fait tourner ; il ne le remplace pas.
- **Noyau est jeune.** Il évolue vite, les plugins en sont à leurs débuts, et le bac à sable des membres exige Linux avec les espaces de noms utilisateur (user namespaces). Sous macOS et Windows, n'accordez des droits sur les agents qu'aux membres en qui vous avez confiance.

## Sources

- Open WebUI : [README et licence](https://github.com/open-webui/open-webui), [fonctionnalités](https://docs.openwebui.com/features/), [agents dans Open Terminal](https://docs.openwebui.com/features/open-terminal/agents), [multi-utilisateur](https://docs.openwebui.com/features/open-terminal/advanced/multi-user), [rôles](https://docs.openwebui.com/features/authentication-access/rbac/roles), [en tant qu'application](https://docs.openwebui.com/getting-started/open-webui-as-app), [sous-agents](https://docs.openwebui.com/features/chat-conversations/chat-features/subagents), [extensibilité](https://docs.openwebui.com/features/extensibility), [points d'accès API](https://docs.openwebui.com/getting-started/api-endpoints)
- T3 Code : [README](https://github.com/pingdotgg/t3code), [documentation utilisateur](https://github.com/pingdotgg/t3code/tree/main/docs/user) (FAQ, passations portables, sous-agents, agents externes, fournisseur Claude, liens invités, politique gérée)
- Claude Code : [index de la documentation](https://code.claude.com/docs/llms.txt), [contrôle à distance](https://code.claude.com/docs/en/remote-control), [mobile](https://code.claude.com/docs/en/mobile), [sur le web](https://code.claude.com/docs/en/claude-code-on-the-web), [équipes d'agents](https://code.claude.com/docs/en/agent-teams), [worktrees](https://code.claude.com/docs/en/worktrees), [plugins](https://code.claude.com/docs/en/plugins/overview), [bac à sable](https://code.claude.com/docs/en/sandboxing), [configuration administrateur](https://code.claude.com/docs/en/admin-setup), [licence](https://github.com/anthropics/claude-code/blob/main/LICENSE.md)
- Noyau : [passerelle de modèles](gateway.md), [sécurité multi-utilisateur](securite-multi-utilisateurs.md), [mémoire des agents](agent-memory.md)
