# Audit ergonomie · Restes des Réglages, puce PR, organisation des onglets

Date : 30 novembre 2026 · Branche : `agent/ergo-leftovers` (depuis `1386ecf`).

Contrôles : `e2e/ergo-leftovers.spec.mjs` et `e2e/project-layout-drag.spec.mjs`, `auditUi` à 1280 et 390 px, thèmes noyau et clair ; libellés EN vérifiés. Mesures « avant » sur `1386ecf`, démo.

## Fenêtres natives

| Mesure | Avant | Après |
|---|---|---|
| Appels `window.confirm` / `prompt` / `alert` dans `src` (hors `dialog-host`) | 76 | 1 (`project-file-utils.js`, module sans React ; passe par le DialogHost qui remplace `window.alert`) |
| Confirmations destructives (retirer un compte Claude/Codex, abandonner une liste, supprimer une recette) | Boîte native grise | `noyauConfirm` ton danger, verbe d'action |
| Association d'un appareil (Courses) | `window.prompt` | `noyauPrompt` titré, exemple d'URL |
| Deux messages d'erreur en français codé en dur | Non traduits | `tr()`, EN/ES/DE |

## Restes de `ergo-reglages.md`

| Point | Avant | Après |
|---|---|---|
| Aide : entrées « visite » | 2 (« Faire la visite guidée » + « Visite guidée ») | 1 ; la carte « Revoir la visite » n'apparaît qu'une fois la visite faite |
| Barre du haut des Réglages | « Réglages · Application » | « Réglages » |
| Préréglages de rappel | Libellés français stockés tels quels | Clés neutres (`1 h`, `tonight 19:00`, `monday 9:00`…), traduites à l'affichage ; anciennes valeurs migrées au chargement (`snoozeKeys`) |
| Runners 390 px : « Outils blender__… pour les agents » | 106 px, tronqué | 298 px, entier |

## Puce PR de l'en-tête

| Mesure | Avant | Après |
|---|---|---|
| Zone tactile, 390 px | 42 × 14 px | 48 × 40 px (pastille visible 24 px) |
| Nom de l'agent, 390 px | 166 px, puce dans la ligne du sous-titre | 116 px sur une ligne, puce à droite centrée sur les deux lignes ; « +N » si plusieurs PR |
| 1280 px | 47 × 20 px | 42 × 20 px, juste après le sous-titre ; largeur du nom inchangée (607 px) |

## Organisation des onglets du projet

| Point | Avant | Après |
|---|---|---|
| Réordonner | Boutons ↑ / ↓ par ligne (2 clics par rang) | Poignée : glisser à la souris ; appui long 320 ms puis glisser au doigt (un balayage sans appui ne soulève rien, la page défile) ; clavier : Espace, flèches / Début / Fin, Espace, Échap annule |
| Retour pendant le glisser | — | Emplacement en pointillé à la place cible, ligne flottante sous le doigt, vibration courte, défilement automatique près des bords, annonce `aria-live` (« soulevé », « position 3 sur 8 », « déposé ») |
| Onglets masqués | — | Gardent leur rang (`reorderVisible`) |
| Mode « organiser » | Éditeur au-dessus du contenu de l'onglet, onglet courant toujours enfoncé | Mode à part : le contenu est remplacé par l'éditeur, aucun onglet enfoncé, l'icône réglages enfoncée ; toucher un onglet, « Terminé » ou Échap quitte le mode |
| Cibles tactiles 390 px | ↑ / ↓ 40 px | Poignée 40 × 40 px |

`auditUi` de l'éditeur : 0 alerte à 1280 et 390 px, sombre et clair. Les boutons fantômes clairs de l'en-tête du projet sont signalés « sans style » depuis avant cette branche (gris identique au gris par défaut du navigateur) : exclus du contrôle, à traiter à part.
