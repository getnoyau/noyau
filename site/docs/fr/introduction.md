# Qu'est-ce que Noyau ?

Noyau fait tourner une équipe d'agents de code IA sur vos propres machines et vous permet de les piloter de partout : ordinateur, navigateur ou téléphone. Il ne revend pas d'accès aux modèles. Il lance les CLI d'agents que vous utilisez déjà, avec vos propres abonnements ou clés API, et transforme chacune en une conversation lisible qui partage mémoire, fichiers, tâches et messages avec le reste de l'équipe.

## Points forts

- **Changement automatique de compte au quota.** Regroupez plusieurs comptes d'un même moteur. Quand l'un atteint sa limite, Noyau déplace l'agent vers un autre compte et il reprend la même tâche. Passer un agent à un autre moteur prend un clic et conserve le fil.
- **Mémoire partagée entre moteurs.** Chaque agent garde une seule mémoire, avec historique, qui survit au passage de Claude Code à Codex ou Gemini. Les agents d'un projet partagent notes et fichiers.
- **Des agents qui se parlent et se délèguent du travail.** Un bus de messages entre agents et des outils en ligne de commande permettent à un agent de confier du travail à un autre et de récupérer la réponse.
- **Tous les moteurs, tous les comptes, quotas en direct.** Claude Code, Codex, Gemini CLI, OpenCode, Antigravity, Cursor, Copilot, Kiro, Pi, tout agent [ACP](https://agentclientprotocol.com) ou votre propre commande. Les fenêtres d'utilisation (5 heures, 7 jours) sont affichées en direct pour chaque abonnement Claude et Codex.
- **Tourne sur votre machine, piloté depuis votre téléphone.** Les agents tournent dans `tmux` sur votre ordinateur ou votre serveur. Suivez-les et répondez-leur depuis l'application web, les applications iOS et Android ou l'application de bureau, avec des notifications push.
- **Missions autonomes et automatisations.** Donnez un objectif à un agent et laissez-le travailler par cycles jusqu'à ce qu'il livre, ou planifiez des prompts récurrents.
- **Le vrai terminal, à côté de la conversation.** Les appels d'outils sont regroupés en cartes lisibles, et le terminal en direct de l'agent est à un clic.
- **Skills, fichiers partagés, voix.** Gérez les skills une seule fois et synchronisez-les avec chaque moteur et chaque compte ; partagez des fichiers entre agents et avec vous ; dictez et parlez à vos agents.
- **API et MCP.** Des clés API personnelles et un serveur MCP pour piloter Noyau depuis d'autres outils.
- **Multi-utilisateur et auto-hébergé.** Comptes, rôles, invitations, partage et journal d'audit pour une équipe sur un seul serveur. Votre code, vos transcriptions et vos données restent sur vos machines. Aucune télémétrie.
- **Passerelle de modèles.** Un point d'accès compatible OpenAI (et le format Anthropic Messages) avec des clés par utilisateur, des règles de modèles et des limites de débit, devant Ollama, vLLM, LiteLLM ou LM Studio, pour que les outils locaux utilisent vos modèles avec leur propre clé.
- **Plugins** *(débutants)*. Les fonctionnalités optionnelles sont livrées sous forme de plugins, désactivés par défaut.

## Essayer

La [démo en ligne](https://getnoyau.com/demo/) tourne entièrement dans votre navigateur sur des données fictives : rien n'est envoyé nulle part. La [visite guidée de 60 secondes](https://getnoyau.com/demo/?tour=1) montre un changement de compte au quota, le passage à Codex avec la mémoire partagée relue, des agents qui s'envoient des messages, un membre de l'équipe dans un bac à sable, les plugins et le téléphone.
