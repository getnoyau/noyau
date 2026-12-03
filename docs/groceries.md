# Courses

Courses est un plugin du catalogue signé, plus un module de Noyau : menus de la semaine, liste de courses partagée
par le foyer et par l'application téléphone, recettes importées depuis un lien, prix datés de sources publiques.
Code, permissions et développement : [getnoyau/noyau-groceries](https://github.com/getnoyau/noyau-groceries).

## Installer

- Administration → Plugins → Catalogue → **Courses**. Coupé par défaut sur une nouvelle installation.
- Une installation qui utilisait l'ancien module le réinstalle seule depuis le catalogue au démarrage. Si le
  catalogue ne répond pas, un bandeau propose « Réinstaller » aux administrateurs.

## Données reprises

Au premier démarrage du plugin, Noyau importe une seule fois, sans rien écraser :

| Ancienne donnée | Où elle va |
| --- | --- |
| Listes, menus, placard, recettes personnelles (`groceries.json`) | Foyer de chaque compte, dans le stockage partagé du plugin |
| Comptes du foyer | Membres du foyer partagé |
| Téléphones associés | Appareils du plugin : les téléphones déjà associés continuent de synchroniser |
| Imports de recettes en cours | File d'imports du compte |
| Relevé de prix, départements suivis | Relevé de prix et réglage `postcodes` |

Les fichiers lus sont renommés en `.imported` ; rien n'est supprimé.

## Compatibilité

- `/api/mobile/groceries` et `/api/groceries/*` gardent le même chemin et les mêmes réponses pour les applications
  déjà installées : ils passent par le plugin.
- `?view=groceries`, les vues enregistrées et les anciens rappels ouvrent la page du plugin.
- Les modifications faites hors ligne dans l'ancienne page et jamais envoyées sont rejouées une fois sur le plugin,
  puis la copie de l'appareil est effacée. Elles restent visibles dans « Modifications en attente » d'ici là.

## Hors ligne

La page du plugin est déclarée utilisable hors ligne : elle a sa tuile sur l'accueil hors ligne et garde la liste
et les derniers prix sur l'appareil. Voir [offline.md](offline.md).
