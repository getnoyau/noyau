# Mémoire partagée par agent

Le bouton **🧠 Mémoire commune** du terminal ouvre les notes durables et le contexte de reprise enregistré. Un même identifiant d'agent stable utilise la même mémoire avec Codex, Claude et Antigravity, y compris après archivage et restauration. Le stockage est privé, sous `.data/agent-memory`, hors de Git, et séparé par agent, par profil propriétaire et par projet ou espace de travail attribué.

## Ce qui est conservé

- Notes durables : décisions, contraintes, état actuel et prochaines étapes, jusqu'à 32 000 caractères. Chaque moteur reçoit la consigne de les mettre à jour avant de terminer un travail ou de changer de contexte.
- Points de reprise automatiques : les six réponses Codex/Claude terminées les plus récentes, limitées à 3 000 caractères chacune. Antigravity n'a pas de hook de fin de réponse ici ; sa transcription identifiée est capturée lors d'un changement de moteur, d'un redémarrage ou d'un archivage.
- Dernier instantané de changement : un extrait borné de la conversation identifiée. Un identifiant de conversation manquant ne se rabat jamais sur la dernière conversation d'un autre agent dans le même dossier.
- Ancienne mémoire de projet Claude : des copies bornées des fichiers natifs `memory/*.md` de l'espace de travail attribué, clairement étiquetées comme source de projet partagée et jamais confondues avec les notes privées de l'agent. Jusqu'à 12 fichiers / 20 000 caractères sont importés ou actualisés au lancement ou à la lecture ; les originaux ne sont jamais modifiés.

La mémoire ne reconstitue pas des conversations passées inconnues et ne conserve pas une transcription illimitée. Les extraits automatiques sont des données historiques, ni de nouvelles commandes ni une autorisation de mise en production. Les notes durables restent la source des décisions à long terme.

## Lancement et reprise de contexte

La création, le changement de moteur, le redémarrage manuel et la restauration au démarrage joignent tous un extrait de mémoire borné et la consigne de le relire et de le mettre à jour. Aucun agent actif n'est redémarré de force lors du déploiement de cette fonction.
Lorsque la mémoire partagée est activée, une conversation non identifiée repart de zéro avec la mémoire de cet agent au lieu de reprendre une conversation arbitraire `--last` / `--continue` appartenant à un autre agent.

- Claude : `--append-system-prompt`, en préservant les instructions natives et l'auto-mémoire.
- Codex : [`developer_instructions`](https://developers.openai.com/codex/config-reference) supplémentaires. Si un réglage personnalisé de developer instructions existe déjà, Noyau le préserve et fournit plutôt la mémoire sous forme de message de contexte initial.
- Antigravity : le dossier de mémoire concerné est ajouté avec `--add-dir` et la mémoire est fournie via `--prompt-interactive`, y compris lors d'une reprise.

Après une compaction, les moteurs reçoivent la consigne de relire la mémoire persistante ; cela ne garantit pas qu'un modèle se souviendra de chaque détail non enregistré. Aucun modèle supplémentaire n'est appelé pour résumer les conversations.

## Commandes des agents

```sh
node scripts/noyau-agent.mjs memory <stable-id|old-id|self> read
node scripts/noyau-agent.mjs memory <stable-id|old-id|self> note "Decision or recovery point"
node scripts/noyau-agent.mjs memory <stable-id|old-id|self> set "Replacement durable notes"
```

`self` exige `NOYAU_SESSION_ID` ; il ne devine jamais à partir de l'espace de travail. Seul le propriétaire peut modifier ; une personne qui consulte un agent partagé peut lire sa mémoire mais ne peut pas modifier ses notes. Les ajouts simultanés sont sérialisés, et l'éditeur rejette les révisions périmées plutôt que d'écraser des notes plus récentes.

Ne mettez jamais de mots de passe, de clés ou de jetons dans la mémoire. Certains motifs évidents d'identifiants sont masqués automatiquement, mais il s'agit d'un effort au mieux, pas d'un système de gestion des secrets. Les fichiers utilisent des permissions privées (dossiers 700, fichiers 600). Purger l'historique des conversations supprime aussi les instantanés et points de reprise automatiques, y compris ceux des anciens périmètres de projet appartenant à ce profil ; les notes rédigées délibérément et la mémoire de projet native de Claude restent séparées et sont conservées.
