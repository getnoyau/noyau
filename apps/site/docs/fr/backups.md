# Sauvegardes

Noyau ne sauvegarde pas encore tout seul. Tout ce qui compte tient dans un seul dossier : copiez-le ailleurs régulièrement (autre disque, NAS, stockage en ligne). Cette page indique quoi copier et comment.

## Ce qu'il faut sauvegarder

| Quoi | Où | Comment le protéger |
|---|---|---|
| Données de Noyau | Le dossier de données | Une archive du dossier, voir plus bas |
| Code de vos projets | Le dépôt Git de chaque projet | Poussez-le sur un serveur distant |
| Moteurs et leurs comptes | Votre dossier personnel (`~/.claude`, `~/.codex`...), ou le volume `noyau-home` avec Docker | Reconnectez-vous après une restauration, ou sauvegardez le volume |

Le dossier de données contient les comptes, réglages, conversations, notes, tâches, fichiers partagés et clés d'accès. Le code de vos projets reste dans leurs dépôts Git : poussez-les sur un serveur distant.

## Trouver le dossier de données

Le chemin exact est affiché dans Administration > Stockage et sauvegardes, sous « Dossier de données ». Par défaut :

| Installation | Dossier de données |
|---|---|
| Installeur (`install.sh`, `install.ps1`) | `~/.noyau/data` |
| Depuis un clone (`node apps/server/bin/noyau.mjs start`) | `.data/` dans le clone |
| Docker | `/data` dans le conteneur, conservé dans le volume `noyau-data` |
| Personnalisé | La valeur de `NOYAU_DATA_DIR`, ou `--data <dossier>` |

## Créer une archive

La même section donne une commande prête à copier avec votre vrai chemin, sous « Archive datée, à lancer sur la machine (Noyau peut rester allumé) : ». Avec le chemin par défaut de l'installeur, elle s'écrit :

```bash
tar czf "noyau-sauvegarde-$(date +%F).tar.gz" -C ~/.noyau data
```

Déplacez ensuite l'archive hors de la machine : autre disque, NAS ou stockage en ligne. Une archive restée sur le même disque ne protège pas d'une panne de ce disque.

### La planifier

Noyau ne planifie pas les sauvegardes. Vous pouvez utiliser le planificateur du système, par exemple une entrée cron sous Linux ou macOS :

```bash
crontab -e
# chaque jour à 03:00, archive dans ~/sauvegardes
0 3 * * * tar czf "$HOME/sauvegardes/noyau-sauvegarde-$(date +\%F).tar.gz" -C "$HOME/.noyau" data
```

Supprimez de temps en temps les anciennes archives pour ne pas remplir le disque. La section Stockage et sauvegardes indique la place occupée par Noyau.

## Garder l'archive privée

Le dossier de données contient des secrets : les empreintes des mots de passe, la clé d'accès du serveur (`access-token`), les clés d'accès et la clé privée du certificat HTTPS local (`tls/`). Traitez l'archive comme un fichier de mots de passe :

- rangez-la dans un endroit que vous seul pouvez lire,
- chiffrez-la si elle quitte votre réseau (disque chiffré, stockage en ligne chiffré),
- ne la versionnez jamais dans un dépôt Git.

## Docker

Avec Docker, les données vivent dans des volumes nommés. `noyau-data` contient les réglages, les conversations et le certificat ; `noyau-home` contient les moteurs et leurs comptes. Les projets sont dans `./workspace` sur l'hôte. Une façon d'archiver le volume de données (adaptez le nom du volume) :

```bash
docker run --rm -v noyau-data:/data -v "$PWD":/backup alpine \
  tar czf "/backup/noyau-sauvegarde-$(date +%F).tar.gz" -C / data
```

Vérifiez les noms exacts avec `docker volume ls` : Compose peut les préfixer du nom du projet.

## Restaurer

Noyau n'a pas de commande de restauration. Restaurer revient à copier des fichiers, Noyau arrêté :

1. Arrêtez Noyau :

   | Installation | Arrêter | Redémarrer |
   |---|---|---|
   | Service Linux ou WSL2 | `systemctl --user stop noyau.service` | `systemctl --user start noyau.service` |
   | Service macOS | `noyau service uninstall` | `noyau service install` |
   | Premier plan (`noyau start`) | Ctrl C | `noyau start` |
   | Docker | `docker compose stop` | `docker compose start` |

2. Mettez le dossier de données actuel de côté au lieu de le supprimer, par exemple `mv ~/.noyau/data ~/.noyau/data.ancien`.
3. Extrayez l'archive dans le dossier parent :

   ```bash
   tar xzf noyau-sauvegarde-2026-11-28.tar.gz -C ~/.noyau
   ```

4. Redémarrez Noyau avec la commande du tableau.
5. Connectez-vous et vérifiez vos comptes, conversations et fichiers. Une fois tout en place, supprimez l'ancien dossier.

Avec Docker, les étapes 2 et 3 se font dans le volume : lancez le même conteneur `alpine` que pour la sauvegarde, avec `tar xzf /backup/<archive> -C /` au lieu de `tar czf`, pendant que le conteneur Noyau est arrêté.

Restaurer sur la même version de Noyau, ou sur une version plus récente, reste le choix le plus sûr. Les connexions des moteurs enregistrées hors du dossier de données peuvent demander une nouvelle connexion sur une nouvelle machine.

## Pages liées

- [Mises à jour](updates.md)
- [Configuration](configuration.md)
- [Installation](install.md)
