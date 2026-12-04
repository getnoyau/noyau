# Plusieurs comptes Claude : préparation

La sélection dans `apps/server/claude-account-selection.js` est une première brique isolée. Elle ne connecte aucun compte et ne déclenche aucun changement automatique. Elle ne retient que les comptes connectés avec des relevés 5 h et 7 j récents et positifs ; elle privilégie le quota hebdomadaire disponible.

`apps/server/claude-accounts.js` prépare des répertoires privés séparés et vérifie le statut avec la commande officielle `claude auth status`, sans exposer sa sortie. Les réglages permettent de créer un emplacement et de copier la commande de connexion officielle à exécuter dans un terminal privé sur le serveur.

La bascule manuelle est reliée au sélecteur de modèle : elle crée une nouvelle session et refuse notamment une session occupée, un compte déconnecté ou un historique absent. Les transcriptions et relevés reçus sont isolés par compte ; le relevé du compte supplémentaire n'est pas garanti. Autonomie et bascule automatique restent désactivées sur ce compte tant que son quota n'est pas suivi de façon fiable. **La connexion Google mobile et la reprise avec un vrai second compte restent à tester avant déploiement.**

## Travail restant avant activation

- Prévoir une interface d'ajout et d'identification des comptes, sans jamais demander ou afficher de mot de passe, jeton ou cookie dans Noyau. L'authentification doit passer par le flux officiel de Claude Code.
- Étudier l'isolation des configurations et des quotas par compte. `CLAUDE_CONFIG_DIR` isole aussi historique, réglages et extensions : ne pas supposer qu'une session existante reste accessible après changement de compte.
- Réutiliser la passation entre moteurs (`handoverPrompt` / `spawnHandoverSession`) pour transférer le contexte vers une nouvelle session Claude associée au compte cible. Adapter la découverte des transcriptions au répertoire de ce compte et préserver les réglages et instructions des agents. Il s'agit d'une passation, pas d'une garantie de reprise native intégrale.
- Vérifier la compatibilité du fonctionnement envisagé avec les conditions Anthropic et le contexte d'utilisation de Noyau ; ne pas intermédier les identifiants Claude.ai.
- Tester la reprise réelle d'une conversation sur un autre compte, la conservation des consignes et la compatibilité avec les agents existants. Aucun basculement pendant un tour actif, une question ou une opération en cours.
- Définir confirmation, retour arrière et gestion des échecs ; éviter les boucles et ne jamais considérer un quota absent ou périmé comme disponible. Séparer quota hebdomadaire et quota 5 h.
- Ajouter tests d'intégration et tests sur de vrais comptes avant toute activation ; aucune bascule automatique n'est active à ce stade.
