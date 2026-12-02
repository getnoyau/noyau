# Carte des agents et de la machine

La carte d'un projet montre deux choses : les agents qui se parlent, et tout ce qui tourne pour ce projet sur la machine. Elle s'ouvre depuis le bouton **Carte** d'un projet ou depuis le menu d'un fil (**Carte du projet**).

La carte est en lecture seule : elle ne démarre, n'arrête ni ne modifie aucun service.

## Vue Échanges

- Chaque message entre agents part comme un paquet sur le lien qui les relie, et s'affiche dans une bulle au-dessus de l'agent.
- Le panneau **Échanges** liste les messages : expéditeur, destinataire, texte, et la réponse quand elle arrive. Un clic ouvre le fil de l'agent.
- Portée : **Ce projet** ou **Tous les projets**, sur 24 heures ou 7 jours.
- Filtre par agent ou par contenu.

## Vue Carte

Les nœuds sont rangés par zone : agents, diffusion, production, infrastructure (ce PC) et API externes.

| Nœud | Source |
|---|---|
| Agents et fondateur | Les agents du projet, leurs messages et les agents qu'ils ont créés |
| Services et timers | Unités systemd de l'utilisateur, rattachées au projet par leur dossier de travail ou leur commande |
| Tâches cron | La crontab de l'utilisateur |
| Modules | Les déclarations `map` des modules du projet (`.noyau/modules/*.json`) |
| API externes | Déclarées par un module ou trouvées par Explorer |

- L'état vient de systemd (actif, échec, code de sortie) et, pour un module, de son action `status` (mise en cache 5 minutes).
- Un nœud en échec passe au rouge. Les indicateurs du haut comptent les agents actifs, les erreurs, la prochaine exécution et les messages.

## Fiche d'un nœud

Un clic sur un nœud ouvre sa fiche :

- à quoi il sert et où il est utilisé ;
- ce dont il dépend et qui l'appelle ;
- dernière exécution et résultat ;
- dernières erreurs et lignes du journal (`journalctl`), valeurs sensibles masquées ;
- noms des clés `.env` utilisées, jamais leurs valeurs ;
- coût : gratuit, abonnement, à l'usage, commission ou inconnu.

Le fondateur peut **corriger** une fiche : sa correction prime sur les scans suivants. Depuis la fiche d'un agent, on peut lui écrire un message.

## Explorer

**Explorer** parcourt les dossiers du projet et les fichiers d'environnement des unités :

- noms des clés `.env`, hôtes d'API appelés, paquets SDK, services et tâches cron ;
- aucune valeur ne sort de la machine : seuls les noms sont relevés ;
- un modèle rédige les fiches à partir de ces indices ;
- les changements attendent **Appliquer**.

Un scan automatique tourne aussi chaque nuit vers 3 h ; ses changements attendent sous le badge Explorer.
