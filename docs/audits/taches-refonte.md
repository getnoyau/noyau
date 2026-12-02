# Refonte des tâches (to-do, tickets, Jira)

Constat du fondateur : des centaines de tâches ouvertes, jamais mises à jour, créées par les agents et restées ouvertes une fois le travail fait. Il ne s'en sert plus.

## Ce que fait T3 Code

Sources : dépôt `pingdotgg/t3code` (branche `main`, décembre 2026).

| Point | Constat | Source |
|---|---|---|
| Unité de travail | Le **fil** (thread) : une session d'agent, avec en option un worktree et une branche. La doc dit « un fil par tâche ». | [docs/user/thread-sidebar.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md) |
| Champs d'un fil | `branch`, `worktreePath`, `pullRequests[]`, `branchPullRequest`, `issues[]`, `settledAt`, `snoozedUntil`, `archivedAt`, `tags` | [packages/contracts/src/orchestrationV2.ts](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/orchestrationV2.ts) |
| Branches | Mode `local` ou `worktree`. Un nouveau worktree reçoit une branche `t3/<hex>`, renommée d'après le premier message. | [packages/contracts/src/environment.ts](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/environment.ts), [packages/shared/src/git.ts](https://github.com/pingdotgg/t3code/blob/main/packages/shared/src/git.ts) |
| PR | Commit, push et PR en un bouton. Une PR créée par le fil, par `gh pr create` ou par l'agent (`link_pull_request`) est liée automatiquement, tout comme une PR ouverte sur la branche du fil. Le mode « watch » sonde toutes les 2 min. | [docs/user/source-control.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/source-control.md), [threadPullRequest.ts](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/threadPullRequest.ts) |
| Tickets | Pas de kanban ni de tickets internes. Les issues GitHub, GitLab, Linear ou Jira se lient aux fils (source `manual` ou `agent`). Le tracker reste la source de vérité. | [packages/contracts/src/issue.ts](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/issue.ts) |
| Fin de vie | Un fil est « réglé » (settled) automatiquement après **7 jours d'inactivité** ou quand **sa PR est fusionnée ou fermée**. Il peut aussi être réglé, mis en pause (snooze) ou archivé à la main, et il se réactive au message suivant. | [docs/user/thread-sidebar.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md) |

Ce qu'on en retient :

- Le statut se **déduit** de signaux forts (la session, la branche, la PR) au lieu d'être tenu à la main.
- « Terminé » arrive par la fusion de la PR ou par l'inactivité, avec une reprise manuelle possible.
- On se lie à un tracker externe plutôt que de le recopier.

## Pourquoi les tâches ne sont jamais mises à jour

1. **Création en masse sans lien.** Le hook `todo-track-hook.js` et le composeur envoient chaque prompt au tri local (`todo-triage.js`), qui crée une tâche pour toute « évolution, même formulée mollement ». La tâche n'est rattachée ni à la session ni à l'agent qui fait le travail.
2. **Clôture devinée.** `todo-autoclose.js` demande au LLM local si la réponse finale déclare livrées des tâches parmi les 30 plus récentes (moins de 30 jours, statut `todo` seulement). Sans lien tâche ↔ session, il échoue presque toujours. Il échoue aussi en silence quand le proxy LLM ne répond pas, et une tâche de plus de 30 jours n'est jamais candidate.
3. **Impasse « À valider ».** Les agents n'ont pas le droit de passer une tâche en `done` (`noyau-todo.mjs status … done` est refusé). `report` et l'autoclose ne vont donc que jusqu'à `review`. Le fondateur ne valide jamais, et tout s'accumule dans cette colonne.
4. **`takenBy` est un texte libre.** C'est le nom de l'agent, jamais effacé, et il casse au renommage. Il n'y a ni statut « en cours » ni lien vers une branche ou une PR.
5. **Doublons.** Le tri ne compare qu'avec les 12 tâches ouvertes les plus récentes, puis cherche un titre identique. `noyau-todo.mjs add` ne vérifie rien.
6. **Aucune notion d'inactivité.** Une tâche oubliée ressemble à une tâche active.

## Modèle retenu

On garde un seul modèle de données : le fichier Markdown existant, avec ses métadonnées `<!-- noyau:{…} -->`. On y ajoute des champs optionnels, écrits seulement quand ils sont renseignés. Les fichiers existants restent lisibles tels quels, sans migration.

| Champ | Rôle |
|---|---|
| `sessionId` | Session d'agent qui travaille sur la tâche (lien fort) |
| `branch`, `pr` `{number,url,state,provider}`, `commit` | Preuves git |
| `key` (`NOY-12`), `type` (`bug`, `feature`, `chore`) | Mode Tickets |
| `proposal` `{kind:"done",evidence,at,by}` | Clôture proposée au fondateur, jamais appliquée seule |

Colonnes de base : `todo` « À faire », `doing` « En cours » (nouvelle), `review` « À valider », `done` « Terminé ».

### Cycle de vie (phase 0)

| Événement | Effet |
|---|---|
| Une demande du fondateur arrive à un agent (tri) | La tâche, créée ou retrouvée, est liée à la session et passe en `doing`. |
| `noyau-todo.mjs take` ou `start` | Lien avec la session, passage en `doing`, branche enregistrée. |
| Fin de tour avec des modifications git | Les tâches `doing` de la session passent en `review`, avec un commentaire indiquant le nombre de fichiers et la branche. |
| PR ouverte ou liée au fil | La PR est enregistrée sur les tâches de la session, qui passent en `review`. |
| PR fusionnée, ou commit rapporté présent sur la branche par défaut distante | `done`. C'est la preuve forte. Réglable : `autoClose: "merged" \| "off"`. |
| Réponse finale qui déclare livrée une tâche non liée | `proposal`, une puce « Terminée ? » à valider. Aucun changement de statut. |
| Aucune activité depuis N jours (`staleDays`, 14 par défaut) | Badge « Inactive » et filtre. Aucune suppression ni fermeture automatique. |
| Création (agent ou tri) proche d'une tâche ouverte du projet (similarité ≥ 0,72) | Pas de nouvelle tâche : un commentaire sur l'existante, renvoyée avec `linked: true`. |

### Modes (phase 1)

Le réglage se fait par projet (`taskMode`), avec un défaut global (`defaultTaskMode`) dans les réglages des tâches.

- **Simple / Kanban** : les colonnes et les cartes légères actuelles.
- **Tickets** : chaque ticket a une clé `PRÉFIXE-n` (le préfixe vient du projet et se modifie), un type, un assigné (agent ou personne) et une branche `NOY-12-titre-court`. La PR est liée et le statut suit la branche et la PR. « Démarrer un agent » sur un ticket crée une session dans un worktree sur la branche du ticket, ou demande à l'agent de basculer dessus si le projet n'utilise pas de worktree.
- Même données pour les deux vues. Les clés sont attribuées à la volée aux tâches d'un projet passé en Tickets, par ordre de création, sans rien perdre.

### Jira (phase 2)

- Un site Jira Cloud par compte : e-mail et jeton d'API, chiffrés comme les jetons Git et jamais renvoyés. L'adresse est contrôlée comme celle d'un GitLab auto-hébergé : https, et aucun hôte interne sauf autorisation de l'administrateur.
- Par projet, le backend est soit « Tâches Noyau », soit « Jira (projet XYZ) ».
- Ce qui est couvert : lecture (JQL), création, transitions (selon la catégorie de statut : `new` → `todo`, `indeterminate` → `doing` ou `review`, `done` → `done`) et commentaires d'agents. La clé Jira sert de nom de branche.
- Synchronisation par passes (à la liaison, sur « Synchroniser », puis toutes les 10 minutes) :
  - les tickets ouverts sans tâche deviennent des tâches (clé, type, statut) ;
  - une tâche créée après la liaison devient un ticket Jira et prend sa clé ;
  - un statut changé dans Noyau depuis la passe précédente part en transition Jira, sinon le statut Jira l'emporte ; le titre suit Jira ;
  - les notes de Noyau et des agents (fin de tour, PR liée, fusion) partent en commentaires ;
  - rien n'est supprimé d'un côté ni de l'autre ; un workflow sans transition possible laisse une erreur visible sur la tâche.
- Routes `/api/jira` réservées à l'utilisateur : ni agent ni jeton d'API n'utilise le jeton Jira.

## Phases

| Phase | Livré |
|---|---|
| 0 | Liens session, branche et PR ; colonne « En cours » ; fin de tour ; fusion → terminé ; propositions ; inactivité ; dédoublonnage ; nouvelles commandes `noyau-todo.mjs` rétrocompatibles |
| 1 | `taskMode` par projet et défaut global ; clés, types, branche et PR sur les cartes ; démarrage d'un agent sur un ticket |
| 2 | Comptes Jira, liaison par projet, import, création, transitions dans les deux sens et commentaires ; tests contre un faux serveur Jira |

## Reste à faire

- Jira : webhooks (aujourd'hui, passes toutes les 10 minutes) ; assigné, priorité, description et commentaires Jira vers Noyau ; tickets fermés depuis plus de 30 jours ; plus de 100 tickets par passe (pas de pagination). Les tâches antérieures à la liaison ne sont pas recopiées dans Jira.
- Liaison plusieurs-à-plusieurs entre tâches et fils, comme les issues de T3. Aujourd'hui, une tâche porte une session.
- Reprise d'une branche de ticket existante dans un nouveau worktree. Aujourd'hui, un second démarrage crée `…-2`.
