# Mises à jour

Trois éléments se mettent à jour séparément : Noyau lui-même (serveur et interface), les moteurs d'agents (Claude Code, Codex, Antigravity) et l'interface déjà ouverte dans votre navigateur ou votre application. Cette page traite chacun d'eux.

## Mettre à jour Noyau

Sur une installation faite avec l'installeur, l'administrateur est prévenu d'une nouvelle version (Administration > Mise à jour) et l'installe en un clic, ou lance :

```bash
noyau update
```

La commande installe la dernière release publiée (étiquette `vX.Y.Z` du dépôt GitHub), sans jamais toucher à l'application en marche tant que la nouvelle n'est pas prête :

1. vérifications : version plus récente, dépôt git sans modification locale, 1,5 Go libres,
2. récupération de l'étiquette et contrôle de sa signature, ou de son commit auprès de GitHub,
3. sauvegarde du dossier de données (sans les gros fichiers) dans `backups/`,
4. copie, `npm ci` et `npm run build` à côté, dans `~/.noyau/app.next`,
5. bascule (l'ancienne version reste dans `~/.noyau/app.previous`), redémarrage du service et contrôle de santé ; en cas d'échec, retour automatique à l'ancienne version.

- `noyau update --beta` accepte aussi les préversions, `noyau update --main` suit la branche principale (`git pull`).
- Sans service (Noyau lancé avec `noyau start` dans un terminal), la commande prépare la nouvelle version puis vous demande de relancer Noyau vous-même.
- Si le dossier de l'application n'est pas un dépôt Git, la commande s'arrête et vous invite à réinstaller avec l'installeur.
- Vérifiez le résultat avec `noyau version`, `noyau status` ou `noyau doctor`.

Avant une grosse mise à jour, une archive du dossier de données coûte peu. Voyez [Sauvegardes](backups.md).

### Depuis un clone ou avec Docker

Depuis un clone manuel :

```bash
git pull --ff-only
npm ci --include=dev && npm run build
```

Relancez ensuite le serveur. Avec Docker, `docker-compose.yml` construit l'image à partir du clone : mettez le clone à jour puis reconstruisez (c'est aussi la commande qu'affiche Administration > Mise à jour) :

```bash
git pull --ff-only && docker compose up -d --build
```

Les données et les moteurs vivent dans les volumes `noyau-data` et `noyau-home` et sont conservés.

Avec npx, relancez `npx github:getnoyau/noyau start` : npx reprend la dernière version de la branche principale.

## Mettre à jour les moteurs d'agents

Les moteurs sont des programmes distincts installés sur la machine. Les administrateurs les mettent à jour dans Administration > Moteurs, carte « Moteurs d'agents » : « Mises à jour de Claude Code, Codex et Antigravity. Un agent déjà lancé garde l'ancienne version jusqu'à sa relance. »

| Bouton | Effet |
|---|---|
| « Tout mettre à jour (n) » | Met à jour chaque moteur qui a une nouvelle version |
| « Mettre à jour » | Met à jour un moteur dont une nouvelle version est connue |
| « Vérifier et mettre à jour » | Pour un moteur dont la dernière version ne peut pas être vérifiée à l'avance |
| « Relancer ceux au repos » | Relance les agents restés sur l'ancienne version, s'ils ne travaillent pas |

Chaque ligne indique la version installée, la nouvelle si elle existe, et le nombre d'agents à relancer. La Vue d'ensemble de l'administration affiche une tuile « Mises à jour » avec le nombre de mises à jour de moteurs en attente.

### Mises à jour automatiques des moteurs

Noyau met aussi les moteurs à jour de lui-même :

- il installe la nouvelle version quand aucun agent de ce moteur ne travaille,
- puis relance les agents périmés un par un, seulement quand un agent est libre depuis deux minutes,
- il laisse de côté les agents en mission autonome active ou qui ont des messages en attente.

Dans un fil resté sur l'ancienne version, une barre indique que la mise à jour sera « appliquée automatiquement dès que l'agent est libre ». « Maintenant » relance l'agent tout de suite ; il reprend sa conversation.

Pour couper les mises à jour automatiques des moteurs, démarrez le serveur avec :

```bash
NOYAU_AUTO_ENGINE_UPDATE=0
```

## Recharger l'interface

Après une mise à jour du serveur, un onglet ouvert peut encore exécuter l'interface précédente.

- Un bouton « Nouvelle version prête » avec « Recharger » apparaît. « Elle s'appliquera seule quand l'onglet sera en arrière-plan. »
- Dans Réglages > Général, la ligne « Mise à jour interface » indique les versions de l'interface, du serveur et du build, avec « Recharger dernière version ».

## Applications de bureau et mobiles

L'application de bureau charge l'interface depuis votre serveur Noyau : elle profite donc des mises à jour d'interface du serveur. L'application elle-même n'a pas de mise à jour intégrée : installez une version plus récente pour la mettre à jour. Voyez [Application de bureau](desktop.md). Les applications mobiles sont traitées dans [Build Android](android-build.md) et [Build iOS](ios-build.md).

## Pages liées

- [Installation](install.md)
- [Configuration](configuration.md)
- [FAQ](faq.md)
