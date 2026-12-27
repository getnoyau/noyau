# Sauvegardes

Noyau se sauvegarde lui-même dans un dossier, un disque externe ou un NAS monté comme un dossier. Tout est inclus par défaut, et une restauration remet tout en place sur la même machine ou sur une neuve.

## L'activer

Ouvrez **Administration > Stockage et sauvegardes**. Seul le propriétaire de l'installation y a accès.

1. Donnez le chemin complet d'un dossier existant sur la machine qui fait tourner Noyau. Un autre disque ou un NAS est préférable : Noyau vous prévient quand le dossier est sur le même disque que vos données.
2. Laissez le chiffrement activé. Noyau affiche une clé de récupération et vous demande d'en retaper un groupe. Gardez la clé ailleurs : sans elle, personne ne peut ouvrir la sauvegarde sur une autre machine.
3. Choisissez la fréquence (chaque jour par défaut), la durée de conservation et le contenu : tout, sans les gros fichiers, ou personnalisé.

Chaque exécution ne copie que ce qui a changé, puis le relit depuis le dossier. Une sauvegarde est **incomplète**, avec les noms, quand un élément choisi n'a pas pu être lu. Une alerte arrive quand la dernière sauvegarde complète est trop ancienne.

## Ce qui est inclus

| Contenu | Remarque |
|---|---|
| Réglages, comptes, projets, agents, tâches, notes, mémoire | Toujours |
| Conversations, y compris celles que Claude Code, Codex et les autres moteurs gardent dans votre dossier personnel | Pour les moteurs autres que Claude Code, Codex et Antigravity, le dossier est restauré sans garantie de reprise |
| Pièces jointes et fichiers de projet | |
| Code jamais poussé et modifications en cours | Votre dépôt n'est pas touché |
| Coffre, clés, connexions et fichiers `.env` | Sauvegardes chiffrées uniquement |

Non inclus : clés SSH (`~/.ssh`), identifiants Git, objets Git LFS, contenu des sous-modules, connexions gardées dans le trousseau macOS, autres fichiers ignorés par Git, caches, modèles et builds.

## Pièces jointes

- Une pièce jointe supprimée reste récupérable 30 jours, puis quitte toutes les versions.
- Une pièce jointe dont le nom annonce un secret (mot de passe, jeton, identifiant...) n'est jamais sauvegardée.
- Une pièce jointe qui peut contenir un secret (petits fichiers `.txt`, `.json`, `.csv`, `.env`, `.pem` ou `.key`, ou noms évoquant des clés et des connexions) n'est sauvegardée que chiffrée, et quitte toutes les versions dès la sauvegarde suivant sa suppression.

Les fichiers écartés sont listés par leur nom après chaque sauvegarde.

## Si beaucoup de fichiers disparaissent

Quand un type de contenu perd plus de la moitié de ses fichiers d'une sauvegarde à l'autre, Noyau vous alerte et ne retire plus rien des sauvegardes tant que vous n'avez pas confirmé que c'était voulu.

## Restaurer

La carte **Restore** liste vos sauvegardes. Cliquez-en une, ou **Restore…**, puis choisissez tout, un projet, une conversation ou un fichier. **Preview** montre ce qui serait ajouté et remplacé. **Restore** prépare les fichiers ; ils sont mis en place au redémarrage de Noyau.

Une restauration s'applique en entier ou pas du tout. Noyau vérifie d'abord la place libre ; en cas d'échec, ou si la machine s'arrête en route, vos fichiers actuels sont remis. S'ils ne peuvent pas l'être, Noyau ne démarre pas et dit quoi faire.

Ce qu'une restauration remplace est mis de côté, pas supprimé. La carte affiche chacun de ces dossiers avec sa taille ; vous les supprimez quand vous n'en avez plus besoin.

Après une restauration complète, ou celle d'un fichier de réglages, **les actions sortantes sont en pause** : rien n'est publié, envoyé, planifié ou lancé tout seul tant que vous n'avez pas appuyé sur **Turn on** en haut de la page. La machine d'origine fait peut-être encore le même travail. Noyau Connect reste actif, pour que vous puissiez toujours joindre la machine. Les agents restaurés restent aussi endormis et les automatisations coupées.

Les connexions des moteurs ne sont restaurées que si vous le demandez : deux machines utilisant la même connexion peuvent se déconnecter l'une l'autre.

Une restauration n'écrit que dans les dossiers de vos moteurs, les données de Noyau et vos dossiers de projet. Les liens qui sortent de leur dossier, les fichiers dans `.git` et les adresses de dépôt autres que HTTPS, SSH ou un dossier local sont écartés.

Pour retirer une pièce jointe de toutes les sauvegardes, choisissez **File** dans la restauration, sélectionnez-la, puis **Delete from backups too**.

### Sur une machine neuve

1. Installez Noyau et ouvrez-le.
2. Dans la carte de restauration, indiquez le dossier de la sauvegarde et la clé de récupération.
3. Aperçu, restauration, redémarrage.

Les chemins sont adaptés au nouveau nom d'utilisateur et au système (Linux ou macOS). Les dépôts sont clonés depuis leur distant, puis le travail non poussé est remis.

Depuis un terminal, même Noyau arrêté :

```bash
noyau backup status
noyau backup run
noyau backup list --from /chemin/du/dossier
noyau backup restore --from /chemin/du/dossier
```

La commande demande la clé de récupération, ou la lit dans `NOYAU_RECOVERY_KEY`.

## Sauvegardes non chiffrées

Vous pouvez désactiver le chiffrement. La sauvegarde laisse alors de côté le coffre, les clés, les connexions, les empreintes de mots de passe, vos serveurs MCP et les fichiers secrets comme `.env`. Elle contient toujours vos conversations et fichiers, avec tout secret que vous y auriez tapé, et ce que vous avez validé ou mis de côté (stash) dans Git. À la restauration, les comptes reviennent sans leurs mots de passe.

## Docker

La destination doit être un dossier monté dans le conteneur Noyau, par exemple `./backups:/backups` sous `volumes`.

## Pages liées

- [Mises à jour](updates.md)
- [Configuration](configuration.md)
- [Installation](install.md)
