# Premier lancement

Après l'installation, Noyau a besoin d'un compte administrateur, d'au moins un moteur connecté et d'un premier projet. Cette page décrit cette première séance. Pour installer Noyau lui-même, voyez [Installation](install.md).

## Ouvrir l'écran de premier lancement

À la fin de l'installation, l'installeur ouvre le navigateur sur l'écran de premier lancement et transmet un code d'installation à usage unique dans l'adresse (`#setup-code=...`). Le code est lu une seule fois puis retiré de la barre d'adresse.

Si le navigateur ne s'est pas ouvert, ou si vous l'avez fermé :

```bash
noyau open --setup         # ouvre l'écran de premier lancement
noyau open --setup --print # affiche seulement l'adresse
```

Avec Docker, le code figure dans le journal du conteneur :

```bash
docker compose logs noyau
```

## Créer le compte administrateur

L'écran s'intitule « Première installation », puis « Crée le compte administrateur ». Ce compte gère les utilisateurs et les réglages de cette machine. Il ne voit pas le contenu des autres comptes.

| Champ | Remarques |
|---|---|
| Code d'installation | Rempli automatiquement si vous venez de l'installeur (« Code repris de l'installateur. »). Sinon, copiez-le depuis le terminal où Noyau a démarré ou depuis le fichier `setup-code` du dossier de données. Il ne sert qu'une fois. |
| Nom | Obligatoire, 50 caractères au plus. |
| E-mail | Facultatif. |
| Mot de passe et Confirme le mot de passe | Une jauge indique la solidité du mot de passe. Les deux champs doivent correspondre. |

Cliquez sur « Créer le compte et entrer ». Le fichier `setup-code` est supprimé dès que le compte existe. Le pied de l'écran permet de changer de langue et de thème avant même d'être connecté.

## L'assistant d'installation

Juste après la première connexion, Noyau ouvre l'« Assistant d'installation ». Il compte sept étapes :

| Étape | Contenu |
|---|---|
| Bienvenue | Un court résumé de Noyau et une vérification de cette machine (version de Node, tmux, service). |
| Moteurs | Claude Code, Codex, Antigravity et les autres moteurs, avec leur état : Installé, Non installé, Connecté, À connecter. |
| Premier projet | Crée un projet à partir d'un nom, ou désigne un dossier de code existant. |
| Accès à distance | Explique comment joindre Noyau depuis le téléphone ou un autre ordinateur. |
| Téléphone | Affiche un QR code pour ouvrir Noyau sur le téléphone. |
| Modules | Active les fonctions facultatives. Tout se modifie plus tard dans Réglages. |
| Premier agent | Lance votre premier agent dans le projet créé. |

Vous pouvez quitter avec « Passer l'assistant » et le rouvrir à tout moment depuis Réglages > Aide et prise en main, depuis la palette Ctrl K ou depuis le panneau d'aide (touche `?` hors d'un champ de texte).

### Moteurs

Noyau ne revend aucun accès : il pilote les agents déjà installés sur cette machine, avec vos propres abonnements. Il en faut au moins un. Pour chaque moteur, l'étape affiche la commande d'installation et la commande de connexion. Lancez-les dans un terminal de la machine : l'écran se met à jour tout seul dès qu'un moteur est prêt. Pour Claude Code et Codex, l'étape propose aussi un bouton d'installation (par exemple « Installer Claude Code »).

### Premier projet

Un nom suffit. Noyau crée alors un dossier vide à ce nom dans votre dossier de projets. Vous pouvez aussi indiquer le dossier d'un code qui existe déjà. Un projet regroupe des agents qui travaillent sur le même code : ils partagent le dossier, leurs fichiers, leur mémoire et leurs messages.

### Accès à distance et téléphone

L'étape Accès à distance propose les mêmes choix qu'Administration > Accès depuis l'extérieur : réseau local seulement, VPN (Tailscale, WireGuard), tunnel Cloudflare, reverse proxy ou HTTPS intégré, avec les commandes à lancer. Noyau marche avec ou sans VPN. L'étape Téléphone attend qu'un téléphone ouvre Noyau et se coche seule ensuite. Le guide complet est dans [Accès à distance](remote-access.md).

## La checklist de prise en main

Le panneau d'aide garde une checklist qui se coche d'après l'état réel de Noyau :

- « Connecter un moteur » : Claude Code, Codex ou Antigravity, connecté avec votre abonnement.
- « Créer un premier projet » : un dossier de code que les agents partagent.
- « Lancer un premier agent » : une tâche, un agent, dans ce projet.
- « Faire la visite guidée » : deux minutes pour repérer chaque écran.
- « Ouvrir Noyau sur le téléphone » : application ou navigateur, pour répondre de partout.

La visite guidée démarre d'elle-même une fois après l'assistant. Vous pouvez la relancer depuis le panneau d'aide.

## En cas de problème

- « Impossible de vérifier la machine » : Noyau termine peut-être son démarrage, ou un moteur met du temps à répondre. Cliquez sur « Réessayer », ou sur « Continuer sans vérifier » puis « Revérifier » plus tard.
- « tmux absent » ou une version de Node trop ancienne : l'étape Bienvenue affiche la commande qui installe les outils manquants. Node 22.13 ou plus récent est requis : relancez l'installeur. Si le service n'est pas installé, la même carte donne la commande qui démarre Noyau avec la machine.
- Pour un diagnostic complet, lancez `noyau doctor`.

## Et ensuite

- [Utiliser Noyau](using.md)
- [Accès à distance](remote-access.md)
- [Sauvegardes](backups.md)
