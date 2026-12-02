# Utiliser Noyau

L'usage quotidien tient en trois notions : les projets, les agents et les conversations. Cette page présente chaque écran, avec les noms de l'interface. Le panneau d'aide (touche `?` hors d'un champ de texte) propose une fiche par sujet et un bouton « Montre-moi » qui lance une courte visite.

## Projets

Un projet regroupe un dossier de code, ses agents, ses fichiers, ses tâches et sa carte des échanges entre agents. Les agents d'un même projet se passent des messages et partagent leur mémoire.

- Créez-en un avec « Nouveau projet » : un nom suffit, ou indiquez un dossier de code existant.
- Les réglages de projet versionnés avec le code (worktrees, scripts, dépôts) sont décrits dans [noyau.json](noyau-json.md).

## Agents

Cliquez sur « Nouvel agent » et choisissez :

- un moteur (Claude Code, Codex, Antigravity et d'autres),
- un dossier ou un projet,
- une consigne.

Chaque agent a son terminal et travaille avec votre propre abonnement. Il avance seul ; vous suivez et répondez quand il le demande. « Lancer une équipe » démarre plusieurs agents sur une même mission : ils se répartissent le travail et se parlent.

## La conversation

Écrivez à l'agent dans la conversation. Trois caractères ouvrent des aides :

| Caractère | Effet |
|---|---|
| `@` | Cite un autre agent ou une note |
| `/` | Ouvre les commandes |
| `#` | Lie une pull request |

Les messages envoyés pendant que l'agent travaille ne se perdent pas : ils attendent leur tour et partent dès qu'il est libre.

## Vue terminal

La vue terminal montre la même session en terminal brut. Elle sert à suivre une commande longue, à voir chaque commande lancée par l'agent ou à répondre à un programme interactif. Sur le téléphone, le menu ••• bascule vers le terminal, change de moteur et indique le contexte encore libre.

## Fichiers du projet

Déposez des documents dans le projet : les agents les lisent et y déposent leurs livrables. Vous pouvez déposer, prévisualiser et donner un fichier à un agent. Une corbeille garde 30 jours ce qui est supprimé. Sur le téléphone, les fichiers du projet se trouvent dans le menu ••• d'un fil.

## Quotas des abonnements

Noyau affiche ce qu'il reste sur chaque abonnement, par fenêtre de 5 heures et de 7 jours. Un clic sur les quotas ouvre le détail par jour. Noyau prévient avant la limite. Si plusieurs comptes d'un même moteur sont connectés, il peut basculer un agent sur un autre compte à la limite, et l'agent reprend la même tâche.

## Recherche et commandes

Appuyez sur Ctrl K, partout, pour ouvrir la palette de commandes. Au clavier, vous pouvez :

- aller à un agent ou à un projet,
- chercher dans les conversations,
- ouvrir une section des réglages,
- lancer une action, comme un nouvel agent ou l'assistant d'installation.

## Sur le téléphone

Installez l'application ou ouvrez Noyau dans le navigateur du téléphone : mêmes agents, mêmes conversations, et une notification quand un agent vous attend. Pour joindre Noyau hors de chez vous, voyez [Accès à distance](remote-access.md). Sur le téléphone, les réglages et l'aide se trouvent dans l'onglet Plus.

## Réglages

Réglages rassemble tout ce qui se modifie. Les sections dépendent de votre rôle et des modules actifs.

| Groupe | Sections |
|---|---|
| Général | Général (langue, confirmations, mise à jour de l'interface), Aide et prise en main, Accueil, Apparence, Notifications |
| Agents | Comptes et moteurs, Comportement des agents, Skills, Fils, Workers IA, Automatisations |
| Accès | Accès API et MCP, Passerelle de modèles, Runners, Cet appareil, Mon compte, Administration, Plugins |
| Système | Machine |

Quelques entrées utiles :

- Réglages > Comptes et moteurs : fournisseurs et comptes connectés. L'installation et les mises à jour des moteurs sont dans Administration.
- Réglages > Mon compte : votre nom, votre thème, votre mot de passe, vos clés d'accès et vos appareils connectés.
- Réglages > Accès API et MCP : des jetons pour piloter Noyau depuis d'autres outils. Voyez [API et MCP](api.md).
- Réglages > Passerelle de modèles : une API compatible OpenAI pour les outils locaux. Voyez [Passerelle de modèles](gateway.md).

## Administration

Les administrateurs voient aussi Administration, qui couvre toute l'installation :

| Section | Contenu |
|---|---|
| Vue d'ensemble | Santé, comptes, agents, quotas, disque et mises à jour en un coup d'œil |
| Comptes | Rôles, droits, limites, invitations, inscriptions, réinitialisations, suspension et suppression |
| Sécurité | Sessions et appareils connectés, clés d'accès, tentatives de connexion |
| Journal | Chaque action d'administration, horodatée et non effaçable |
| Moteurs | Moteurs autorisés, installation et mises à jour de Claude Code, Codex et Antigravity |
| Ollama | Modèles locaux servis par cette machine |
| Passerelle de modèles | Fournisseurs, modèles, règles et clés de l'API compatible OpenAI |
| Plugins et modules | Ce que l'installation propose, et à qui |
| Accès depuis l'extérieur | Réseau local, VPN, tunnel ou accès direct, puis ports et adresse d'écoute du serveur |
| Stockage et sauvegardes | Place occupée sur le disque et ce qu'il faut sauvegarder |

L'usage de Noyau à plusieurs est décrit dans [Sécurité multi-utilisateurs](securite-multi-utilisateurs.md).

## Pages liées

- [Premier lancement](first-run.md)
- [Mémoire des agents](agent-memory.md)
- [Plugins](plugins.md)
