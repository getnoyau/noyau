# Audit ergonomie des fenêtres surgissantes

Date : 29 novembre 2026 · Branche : `agent/ergo-dialogues` · Hors périmètre : pages Réglages et Administration.

Contrôle automatisé : `e2e/ergo-dialogues.spec.mjs` (cas dans `e2e/overlay-cases.mjs`, contrôles dans `e2e/overlay-probe.mjs`), à 1280 et 390 px, thèmes noyau et clair, FR et EN.

## Critères vérifiés

| Critère | Contrôle |
|---|---|
| Ouverture / fermeture | Escape ferme la couche du dessus seulement ; clic à l'extérieur ferme (sauf feuille plein écran au téléphone) ; bouton Fermer / Annuler visible |
| Focus | Entre dans la fenêtre à l'ouverture, Tab y reste, revient au bouton d'origine à la fermeture |
| Placement | Jamais hors écran, jamais sous la barre du bas ni le compositeur |
| Hauteur | Hauteur max + défilement interne |
| Boutons | Principal à droite (bureau) ; pleine largeur en bas (téléphone), secondaires au-dessus |
| Textes / thèmes | EN complet, contraste lisible en sombre et clair (`auditUi`) |

## Correctifs transverses

| Défaut | Correctif |
|---|---|
| Escape ne fermait pas la plupart des modales `.modal-backdrop` (nouvel agent, équipe, éditer l'agent, dossier de tâches…) | `src/overlay-layers.js` : gestionnaire global des couches ; Escape ferme la couche du dessus quand le composant ne l'a pas déjà fait |
| Focus resté sur la page derrière (nouvel agent, éditer, quotas, coûts, fichiers) ; Tab sortait de la fenêtre | Même module : focus initial (autofocus, premier champ ou panneau), piège Tab, retour du focus |
| Modales sans `role="dialog"` ni nom (éditer l'agent, projet, dossier, suppression de liste, « × » muet) | Rôle, `aria-modal`, nom tiré du titre, nom « Fermer » sur les « × » ajoutés automatiquement ; rôle explicite sur les modales de tâches |
| Menus « Nouveau », compte et contexte : ni Escape ni clic extérieur (fond limité à la barre latérale) | `src/use-dismiss.js` (Escape + pression extérieure) ; laisse la main à une modale ouverte depuis le menu |
| `window.confirm` / `window.prompt` natifs (boîte grise du navigateur, non traduite, hors thème) | `noyauConfirm` / nouveau `noyauPrompt` stylés partout hors Réglages ; ton danger et verbe d'action (« Supprimer », « Retirer »…) sur les confirmations destructives |
| Boîte de confirmation au téléphone : boutons côte à côte, petits | Feuille en bas, boutons 44 px empilés, principal en dernier ; hauteur max + défilement |
| Modales `.modal` au téléphone : Annuler et action principale côte à côte (dossier de tâches, suppression de liste…) | Règle commune (`src/design/views.css`) : boutons 44 px, principal pleine largeur en bas |
| Bouton danger `.danger-action` illisible en clair (2,2 : 1) | Jeton `--ny-state-error` pour le texte, le fond et la bordure |

## Inventaire et défauts par fenêtre

| Fenêtre | Défauts relevés | État |
|---|---|---|
| Nouvel agent | Escape inactif, focus dehors ; double chevron « Plus de moteurs » au téléphone | Corrigé |
| Menu « Nouveau » (barre latérale) | Ni Escape ni clic extérieur | Corrigé |
| Nouvelle équipe | Escape inactif | Corrigé |
| Palette Ctrl+K / À traiter | Thème clair : fond resté sombre (`--panel` non défini), titres illisibles ; micro 26 px contre champ 20 px ; pastilles d'état peu contrastées ; champ 26 px au téléphone | Corrigé |
| Fermer l'agent | « Quitter totalement » peu lisible en clair | Corrigé (jeton `--ny-state-error`) |
| Éditer l'agent | Escape inactif, focus dehors, sans rôle | Corrigé |
| Description de l'agent | Escape inactif ; au bureau, le nom et le bouton ⓘ passaient sous les actions de la carte (★ ⏻ Éditer), invisibles hors survol mais cliquables | Corrigé (`useEscape` ; actions inertes tant qu'elles sont masquées, place réservée au survol) |
| Moteur et effort (téléphone) | Curseur d'effort 32 px | Corrigé (40 px) |
| Options des tâches (téléphone, clair) | Boutons gris au style navigateur | Corrigé (jetons du thème) |
| Statistiques de quotas | Focus dehors ; plages 38 px au téléphone | Corrigé |
| Coûts d'usage | Focus dehors ; onglets et plages 32 px au téléphone | Corrigé |
| Synchronisation, notifications | — | Conforme (feuilles au téléphone) |
| Menu « ••• » d'un fil, clic droit | — | Conforme |
| Menu du compte | Clic extérieur sans effet hors barre latérale | Corrigé |
| Aide | — | Conforme (texte lecteur d'écran masqué volontairement) |
| Actions de l'agent, À traiter du projet, moteur, autorisations | — | Conforme |
| Outils du compositeur (téléphone) | Escape inactif | Corrigé |
| Contexte | Escape et clic extérieur inactifs ; boutons sans style en clair | Corrigé |
| Nouveau projet, modifier le projet | Sans rôle ni nom | Corrigé |
| Partage, suppression de projet | — | Conforme |
| Options des tâches (`<details>`) | Ni Escape ni clic extérieur | Corrigé |
| Nouveau dossier de tâches | Ouvert depuis le menu, Escape avalé par le menu ; textes FR en dur (« DOSSIER », « Sous-dossier dans », exemples) ; action principale pas en bas au téléphone | Corrigé |
| Suppression de liste | Sans rôle ni nom ; bouton « Supprimer la liste » peu lisible en clair ; boutons côte à côte au téléphone | Corrigé |
| Import / export de notes | — | Conforme |
| Vider la conversation (confirmation) | Boîte native avant | Corrigé (boîte Noyau) |
| Fichiers de l'agent | Focus dehors | Corrigé |
| Toast « Annuler » (`.ny-undo-toast`) | Posé sur la barre du bas au téléphone | Corrigé (au-dessus de la barre) |
| Toasts de notification, notes, fichiers | — | Conforme (déjà décalés au téléphone) |

## Reste à faire hors périmètre

- Réglages et Administration (autre agent) : `window.confirm` restants dans `src/codex-accounts.jsx` et `ClaudeAccountsSettings` (`src/engine-controls.jsx`).
- `src/groceries.jsx` (application Courses autonome) garde les boîtes natives.
- Échecs e2e préexistants (identiques sur `812fb35`) : `composer-stable` (micro au téléphone), `agent-conversation` lignes 68, 99, 264 et 279.
