# Assistant vocal

Parlez à Noyau : il ouvre des pages, répond à partir de vos propres données et propose de lancer un agent pour tout le reste.

## Ce que vous pouvez dire

- **Aller quelque part** : « va à l'accueil », « ouvre la conversation Atlas ».
- **Agir sur les tâches** : « crée une tâche pour le projet Atlas : appeler Paul », « marque-la comme faite ». Une carte demande un toucher ou un « oui » avant tout changement.
- **Interroger vos données** : « qu'est-ce que j'ai de prévu vendredi ? » lit vos tâches, rappels, automatisations, exécutions de playbooks et publications prévues.
- **Interroger un plugin** : les plugins ajoutent leurs pages et leurs réponses. Avec Social : « mes abonnés sur les sept derniers jours ».
- **Tout le reste** : une demande qu'aucune page ni donnée ne couvre devient une carte avec son objectif, le moteur et le livrable (un rapport, un tableau de bord ou une page web). Confirmez, et l'agent démarre.

Quand vous parlez dans la conversation d'un agent, vos mots vont à cet agent. Commencez par « Noyau » pour vous adresser à Noyau.

## Confidentialité

- La dictée simple ne quitte jamais votre serveur.
- Une demande qui n'est pas une commande connue part vers un modèle seulement si *Laisser Noyau utiliser un modèle pour les autres demandes vocales* est activé dans les Réglages. Le modèle reçoit les noms de vos vues et projets, et ne lit vos tâches, rappels et agents que pour répondre.
- *Garder un journal des commandes vocales* conserve les commandes, jamais la dictée, 30 jours sur votre serveur. Vous pouvez le vider à tout moment.

## Pour les auteurs de plugins

Un plugin peut déclarer des liens directs et des requêtes en lecture seule dans le bloc `contributes.voice` de son manifeste : ils deviennent des outils de l'assistant. Voir le [guide des plugins](plugins-guide.md).
