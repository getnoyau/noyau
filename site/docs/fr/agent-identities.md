# Identités d'agent stables

`node scripts/noyau-agent.mjs list` expose :

- `id` : identité publique persistante, indépendante du fournisseur (`noyau-agent-…`). Utilisez-la dans les instructions de projet et les appels entre agents.
- `assistant` : moteur actuel, indépendant de l'identité.
- `sessionId` : nom technique de la session tmux. Les anciennes sessions peuvent encore contenir ici un nom de moteur.
- `aliases` : identifiants historiques vérifiés, acceptés par `send`, `read`, `assign` et `stop`.

Un changement de moteur relance le premier volet dans la session tmux existante au lieu de créer et de supprimer des identités d'agent. L'identité publique, les alias, la date de création, le projet et les protections des agents principaux sont conservés. Les identifiants de conversation propres au fournisseur sont effacés avant l'enregistrement de la nouvelle conversation. Les hooks tardifs du moteur précédent sont ignorés.

Au démarrage, les agents existants reçoivent une identité neutre et des alias à partir de leur filiation explicite `migratedFrom`. Les identités et les alias sont conservés dans le stockage des sessions et survivent à l'archivage et à la restauration. Les identifiants stables et les alias fonctionnent aussi pour ouvrir un agent dans l'application web.

## Réparer d'anciennes références

Les anciennes versions de Noyau supprimaient les métadonnées du prédécesseur lors d'un changement de moteur. Une référence `migratedFrom` directe peut être récupérée automatiquement ; les liens plus anciens dont il ne reste aucune trace ne peuvent pas être déduits sans risque à partir des noms ou des projets. Après avoir vérifié la propriété d'un ancien identifiant, son propriétaire peut l'enregistrer explicitement :

```sh
node scripts/noyau-agent.mjs alias <stable-id> <verified-old-id>
```

Les identifiants existants appartenant à un autre agent sont rejetés, y compris ceux d'agents privés d'un autre profil. Les identifiants ambigus échouent au lieu de sélectionner une cible. Les identifiants Noyau inconnus ne se rabattent jamais sur une correspondance approximative par nom, projet ou dossier. La visibilité par profil et les protections contre l'arrêt des agents principaux s'appliquent aussi à travers les alias.
