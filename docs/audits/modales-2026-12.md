# Fenêtres modales : refonte (décembre 2026)

Date : 2 décembre 2026 · Branche : `agent/modales` · Suite de `docs/audits/ergo-dialogues.md` (Escape global, piège du focus, confirmations Noyau : acquis, non refaits).

Captures : `NOYAU_SHOTS_DIR=… npx playwright test e2e/ergo-dialogues.spec.mjs` ; avant = `origin/main` (0b62433c), après = cette branche. Archive « modales-avant-apres.zip » dans les fichiers du projet.

## Constat avant

Six familles de fenêtres coexistaient, chacune avec ses marges, son en-tête et ses boutons :

| Famille | Classes | Exemples |
|---|---|---|
| Modale historique | `.modal-backdrop` › `.modal` / `.modal-head` / `.modal-actions` (styles.css, views.css, mobile.css) | Nouvel agent, Éditer, Projet, Fichiers, Mémoire, Workflows |
| Création | `.ny-create-modal` + surtitre « CRÉATION » (views.css, project-chat.css) | Nouvel agent, Nouvelle tâche, Nouvelle équipe, Projet |
| Fenêtres maison | `.nyu`, `.qs-panel`, `.nyra`, `.nysh-dialog`, `.nyi`, `.nycf`, `.git-dialog`, `.amap-dialog`, `.skills-dialog`, `.pb-dialog`, `.nyt-modal`, `.tracking-modal`, `.share-sheet` | Quotas, coûts, partage, import de notes, Git, Skills… |
| Feuilles mobiles | `.ny-sheet` (mobile.css), `.engine-sheet`, `.ny-tmenu` | Projets / Plus / Nouveau, moteur, menu du fil |
| Confirmations | `noyauConfirm` / `noyauPrompt` / `noyauAlert` (dialog-host.css) | Une centaine d'appels |
| Menus et popovers | ~30 surfaces avec chacune leur fond, rayon et ombre | Compte, Nouveau, fil, contexte, autorisations, Git, notes… |

Défauts relevés sur les captures avant (1280 et 390, sombre et clair) et à la lecture du code :

| Défaut | Où |
|---|---|
| Surtitres en capitales différents d'une fenêtre à l'autre (« CRÉATION », « DOSSIER », « QUOTAS IA », « USAGE »), titre parfois réduit à 14 px | Créations, dossier, quotas, coûts |
| Bouton principal de deux verts différents (vif ou foncé selon la fenêtre) et de hauteurs différentes (32, 36, 44 px) | Nouvelle tâche, Nouveau dossier contre Nouvel agent |
| Boutons empilés dans une fenêtre, côte à côte dans la voisine, au téléphone | Partager (côte à côte) contre Nouvel agent (empilés) |
| Moteur et effort : carte centrée au téléphone au lieu d'une feuille, couleurs en dur | `engine-controls.jsx` |
| Quotas et coûts au téléphone : pseudo-page sans fond, corps vide sous les onglets | `quota-stats.jsx`, `usage.jsx` |
| Pas de poignée ni de glissement pour fermer sur les feuilles maison | Toutes sauf `.ny-sheet` |
| Fond qui défile derrière la fenêtre (aucun verrouillage commun) | Toutes les familles maison |
| Clavier iOS : la feuille restait en bas, champ masqué | Nouveau dossier, prompt, partage |
| Escape sans effet : fond sans gestionnaire de clic | Approbation téléphone, retrait de playbook |
| Focus perdu quand la fenêtre était ouverte depuis un élément de menu (l'élément disparaît) | Nouvel agent, Nouvelle tâche, Projet |
| Bouton danger peu lisible (2,8 : 1) | Suppression de liste |
| Menus : rayons 6 à 14 px, ombres et fonds différents, lignes de 28 à 40 px | Tous les menus |
| Composant jamais rendu | `ClaudeAccountSwitcher` |

## Base unique

`src/ui/modal.jsx` + `src/ui/modal.css` : un seul composant `<Modal>`.

| Élément | Règle |
|---|---|
| Structure | `.ny-modal-layer` (fond) › `.ny-modal` : en-tête (icône facultative, titre, description, ×), corps défilant, pied (texte à gauche, actions à droite) |
| Tailles | `sm` 420 (confirmation), `md` 560 (formulaire), `lg` 760, `xl` 960 ; hauteur max min(100dvh − 48 px, 900 px), `lg`/`xl` de hauteur fixe (760 px), corps défilant |
| Téléphone | `phone="sheet"` : feuille du bas avec poignée, glisser vers le bas pour fermer ; `phone="full"` : plein écran (formulaires longs) ; safe-area en haut et en bas |
| Boutons | `.ny-btn` 32 px au bureau, 44 px au téléphone ; principal (ou danger) en dernier : à droite au bureau, pleine largeur en bas au téléphone, secondaires au-dessus |
| Clavier | Focus initial sur le premier champ (Annuler pour un danger), Tab piégé, Échap ferme la fenêtre du dessus seulement, focus rendu à l'ouvreur (ou au bouton qui a ouvert le menu) |
| Fermeture | Clic sur le fond (pas un glissé qui y finit) ; `dismissible={false}` pendant un travail en cours |
| Empilement | `--ny-z-modal` 1000, `--ny-z-alert` 1100 : une confirmation passe toujours au-dessus |
| Fond | Défilement bloqué tant qu'une fenêtre est ouverte (compteur partagé) |
| iOS | `visualViewport` : la feuille remonte au-dessus du clavier (`--ny-kb`), le champ actif reste visible |
| Accessibilité | `role="dialog"` (ou `alertdialog`), `aria-modal`, `aria-labelledby` / `aria-describedby` |
| Mouvement | Fondu + légère montée 160 ms au bureau, glissement 240 ms au téléphone ; aucune animation avec `prefers-reduced-motion` |

Menus et popovers : `src/design/overlays.css` donne une seule surface (fond relevé, bordure, rayon 8, ombre `--ny-shadow-pop`) et une hauteur de ligne commune (32 px au bureau, 44 px au téléphone) à toutes les listes ; chaque composant garde sa position et son contenu.

## Inventaire (82 fenêtres)

« Avant (style) » : classes d'origine. « Après » : `<Modal>` = migrée sur le composant ; « Surface commune » = menu ou popover aligné par overlays.css ; « hors gabarit » = cas particulier assumé (voir plus bas).

| # | Fenêtre | Fichier | Type | Déclencheur | Où | Avant (style) | Après |
|---|---|---|---|---|---|---|---|
| 1 | « Fermer l'agent » | main.jsx:1022 (now `<Modal>`) | confirm | Close an agent (event `noyau:close-agent`) | bureau + téléphone | `ny-modal-layer` + `ny-modal close-agent-modal` | `<Modal>` |
| 2 | Menu du compte | main.jsx:1345 | menu | Profile avatar in the sidebar | bureau | `profile-menu-backdrop` + `nav.profile-menu` | Surface commune (overlays.css) |
| 3 | Menu contexte (jauge) | main.jsx:1503 (ContextPanel) | popover | Context gauge in the thread header | bureau (phone: sub-page of #24) | `context-control-menu` | Surface commune (overlays.css) |
| 4 | Description agent (carte) | main.jsx:1682 | popover | « i » on a dashboard agent card | bureau + téléphone | `agent-desc-backdrop` + `agent-desc-popover card-desc-popover` | Surface commune (overlays.css) |
| 5 | « Taguer une tâche » | main.jsx:1748 (now `<Modal>`) | modal | Tâche key on the terminal keyboard bar | bureau + téléphone | `ny-modal-layer` + `ny-modal todo-picker` (phone=full) | `<Modal>` |
| 6 | Détail tâche | main.jsx:1804 | fullscreen | Open a task (Tâches page / thread) | bureau + téléphone | `todo-detail-overlay` | Écran plein (détail), hors gabarit |
| 7 | Dock « Agent finances » | main.jsx:4357 (portal) | floating panel | Always shown on the Finances pages | bureau + téléphone | `aside.finance-agent-dock` | Dock permanent, hors gabarit |
| 8 | « Nouvelle liste » | main.jsx:5101 (now `<Modal>`) | modal | Tâches › new folder | bureau + téléphone | `ny-modal todo-folder-modal` | `<Modal>` |
| 9 | « Liaison iCloud » | main.jsx:5184 (now `<Modal>`) | modal | Calendar › sync | bureau + téléphone | `ny-modal calendar-sync-modal` (phone=full) | `<Modal>` |
| 10 | Options Tâches | todo-command-menu.jsx:12 (used main.jsx:6525) | menu (`<details>`) | « Options » on the Tâches page | bureau + téléphone | `details.todo-command-more` › `todo-command-panel` | Surface commune (overlays.css) |
| 11 | Réglages des tâches | task-links.jsx:165 | popover | Options › Réglages (main.jsx ~6590) | bureau + téléphone | `task-settings` | Surface commune (overlays.css) |
| 12 | Menu carte tâche | todo-card-menu.jsx:14 (portal) | menu | « ⋯ » on a task card | bureau + téléphone | `todo-card-menu-panel todo-card-menu-floating` | Surface commune (overlays.css) |
| 13 | Date d'échéance | main.jsx:7334 | popover | Date chip / card menu › date | bureau + téléphone | `todo-date-popover` | Surface commune (overlays.css) |
| 14 | « Supprimer la liste » (×2) | main.jsx:7702 and 7872 | confirm | Delete-folder button | bureau + téléphone | `modal-backdrop` + `modal todo-delete-modal` | `<Modal>` |
| 15 | Menu colonne | main.jsx:8080 | menu (`<details>`) | « ⋯ » on a board column | bureau + téléphone | `details.todo-column-menu` › `todo-column-menu-panel` | Surface commune (overlays.css) |
| 16 | « Effacer l'historique » | main.jsx:8286 (ClearHistoryModal) | confirm | Settings › history | bureau + téléphone | `modal-backdrop` + `section.modal` | `<Modal>` |
| 17 | Description agent (fil) | main.jsx:10015 | popover | Thread menu › « Description de l'agent » | bureau + téléphone | `agent-desc-backdrop` + `agent-desc-popover terminal-desc-popover` | Surface commune (overlays.css) |
| 18 | « Fichiers du projet » | main.jsx:10054 | modal | Files button in the thread header | bureau + téléphone | `modal-backdrop` + `modal agent-project-files-modal` | `<Modal>` |
| 19 | « Texte de l'écran » | main.jsx:10056 | modal | Terminal › copy screen text | bureau + téléphone | `modal-backdrop` + `modal terminal-snapshot` | `<Modal>` |
| 20 | « Nouvel agent » | main.jsx:10297 (NewSessionModal) | modal | « + » / Nouveau › agent | bureau + téléphone | `modal-backdrop` + `modal new-agent-modal ny-create-modal` | `<Modal>` |
| 21 | « Éditer » l'agent | main.jsx:10454 (EditSessionModal) | modal | Edit an agent | bureau + téléphone | `modal-backdrop` + `section.modal` | `<Modal>` |
| 22 | « Projet » (créer/éditer/cloner) | main.jsx:10599 (ProjectModal, embeds RepoPicker git-accounts.jsx:108) | modal | Nouveau › projet / edit project | bureau + téléphone | `modal-backdrop` + `modal project-modal ny-create-modal` | `<Modal>` |
| 23 | Mode vocal | main.jsx:10983 | floating panel | Voice button (while listening) | bureau + téléphone | `aside.voice-overlay` (`.folded`) | Bandeau vocal, hors gabarit |
| 24 | Menu « ⋯ » du fil / du projet | threads/thread-menu.jsx:65 (used main.jsx:4179, 10043) | menu (desktop popover, phone sheet) | « ⋯ » in the thread/project header | bureau + téléphone | `ny-tmenu-layer` › `ny-tmenu-backdrop` + `ny-tmenu` | Surface commune (overlays.css) |
| 25 | Menu contextuel fil (sidebar) | threads/threads-host.jsx:206 | context menu | Right-click / long-press on a thread | bureau + téléphone | `ny-thread-menu` | Surface commune (overlays.css) |
| 26 | Partager (fil/projet/note) | share-dialog.jsx:46 | modal | Share action (threads-host, notes, shared-view) | bureau + téléphone | `nysh-backdrop` + `nysh-dialog` | `<Modal>` |
| 27 | Sidebar mobile (drawer) | main.jsx:12194 + shell/sidebar.jsx:182 | drawer | Hamburger « ☰ » (`setMenu`) | téléphone | `menu-backdrop` + `aside.sidebar.open` | Tiroir de navigation, hors gabarit |
| 28 | Menu « Nouveau » (sidebar) | shell/sidebar.jsx:187 | menu | « + » in the sidebar | bureau | `sidebar-new-menu` | Surface commune (overlays.css) |
| 29 | Feuille « Projets » | workspace-navigation.jsx:162 | sheet | Projets tab in the bottom bar | téléphone | `ny-sheet-backdrop` + `ny-sheet` | `<Modal>` |
| 30 | Feuille « Plus » | workspace-navigation.jsx:178 | sheet | « Plus » tab | téléphone | same | `<Modal>` |
| 31 | Feuille « Nouveau » | workspace-navigation.jsx:196 | sheet | Plus › Nouveau | téléphone | same | `<Modal>` |
| 32 | Menu « Nouveau » (pop) | new-menu.jsx:55 | menu | NewMenuButton (dashboard / header) | bureau + téléphone | `ny-newmenu-pop` | Surface commune (overlays.css) |
| 33 | « Nouvelle tâche » | new-menu.jsx:89 | modal | Nouveau › tâche | bureau + téléphone | `modal-backdrop` + `modal ny-create-modal ny-newtask-modal` | `<Modal>` |
| 34 | « Nouvelle équipe » | project-chat.jsx:180 | modal | Nouveau › équipe / project | bureau + téléphone | `modal-backdrop` + `modal team-launch ny-create-modal` | `<Modal>` |
| 35 | Nouveau fichier | create-file-modal.jsx:47 (portal) | modal | Terminal keyboard bar › file | bureau + téléphone | `modal-backdrop nycf-backdrop` + `form.nycf` | `<Modal>` |
| 36 | Mémoire de l'agent | agent-memory.jsx:160 (portal) | modal | Thread menu › Mémoire / warning | bureau + téléphone | `modal-backdrop` + `modal ny-mem-modal` | `<Modal>` |
| 37 | « Travailler dessus » (accès distant) | remote-access.jsx:119 (portal) | modal | Thread/project menu › Travailler dessus | bureau + téléphone | `nyra-backdrop` + `nyra` | `<Modal>` |
| 38 | Panneau Git | git-panel.jsx:387 | drawer (side panel) | Changes / Git button in the thread | bureau + téléphone | `git-backdrop` + `aside.git-panel` | Tiroir latéral Git, hors gabarit |
| 39 | Menu Git (affichage / branche) | git-panel.jsx:161 and 369 | menu | Buttons in the Git header | bureau + téléphone | `git-menu` (`git-branch-tools`) | Surface commune (overlays.css) |
| 40 | Sélecteur de commit | git-panel.jsx:57 | dropdown | Commit button | bureau + téléphone | `git-commit-menu` (listbox) | Surface commune (overlays.css) |
| 41 | Info « tour » | git-panel.jsx:350 | popover | « i » button | bureau + téléphone | `git-turn-popover` | Surface commune (overlays.css) |
| 42 | « Commiter et publier » | git-ship.jsx:43 | modal | Git panel › Ship | bureau + téléphone | `git-dialog-backdrop` + `git-dialog` | `<Modal>` |
| 43 | Navigateur d'aperçu | browser-preview-panel.jsx:102 | drawer / floating | Browser button in the thread | bureau + téléphone | `aside.browser-drawer(.floating)` | Tiroir/flottant navigateur, hors gabarit |
| 44 | Modèle et effort | engine-controls.jsx:91 (portal) | sheet / popover | Engine chip in the composer | bureau + téléphone | `engine-sheet-backdrop` + `engine-sheet` | `<Modal>` |
| 45 | Outils du message | agent-conversation.jsx:1771 (portal) | popover | « Plus d'outils » in the composer | bureau + téléphone | `agent-chat-tools-layer` › `agent-chat-tools-backdrop` + `agent-chat-tools-panel` | Surface commune (overlays.css) |
| 46 | Mentionner un agent | agent-conversation.jsx:1692 | popover | @ tool in the composer | bureau + téléphone | `agent-tag-panel` | Surface commune (overlays.css) |
| 47 | Autocomplete @ / slash | agent-conversation.jsx:1688-1689 | dropdown | Typing @ or / | bureau + téléphone | `agent-tag-panel agent-tag-autocomplete (agent-slash-menu)` | Surface commune (overlays.css) |
| 48 | Citer une PR | composer-pr-picker.jsx:14 | popover | PR tool in the composer | bureau + téléphone | `agent-tag-panel agent-pr-picker` | Surface commune (overlays.css) |
| 49 | Timeline (drawer) | agent-conversation.jsx:1486 | drawer | Timeline toggle (open by default if width > 900) | téléphone (backdrop) | `agent-chat-timeline-backdrop` + `agent-chat-timeline-sidebar` | Tiroir de chronologie, hors gabarit |
| 50 | Réserve de prompts | prompt-stash.jsx:116 (portal) | popover | Stash button in the composer | bureau + téléphone | `prompt-stash-menu` | Surface commune (overlays.css) |
| 51 | Autorisations | permission-modes.jsx:97 (portal) | menu | Permission chip in the composer | bureau + téléphone | `permission-menu` | Surface commune (overlays.css) |
| 52 | Visionneuse d'images | image-lightbox.jsx:62 (portal) | lightbox | Click an image (chat, tracker) | bureau + téléphone | `ny-lightbox` | Visionneuse, hors gabarit |
| 53 | Zoom image note | note-file.jsx:98 | lightbox | Click an image in a note | bureau + téléphone | `nyn-lightbox` | Visionneuse, hors gabarit |
| 54 | Notifications | notification-center.jsx:179 | popover / sheet | Bell | bureau + téléphone (phone: portal `nyc-layer`, `nyc-sheet`) | `nyc-layer` + `nyc-panel(.nyc-sheet)` | Surface commune (overlays.css) |
| 55 | Rappel | notification-center.jsx:328 | popover / sheet | Reminder button (notes) | bureau + téléphone | `nyc-panel nyc-remind-panel` | Surface commune (overlays.css) |
| 56 | Synchronisation | offline/sync-status.jsx:134 | popover / sheet | Sync indicator (header) | bureau + téléphone | `nyc-panel nys-panel(.nyc-sheet)` | Surface commune (overlays.css) |
| 57 | Palette de commandes | command-palette.jsx:312 | modal | Ctrl+K | bureau + téléphone | `modal-backdrop palette-backdrop` + `palette` | Lanceur : surface de la modale (overlays.css) |
| 58 | Boîte « À traiter » | command-palette.jsx:433 | dropdown | Inbox button in the thread header | bureau | `project-inbox-menu` | Surface commune (overlays.css) |
| 59 | Usage / quotas | usage.jsx:170 (portal) | modal | Quota card (dashboard) | bureau + téléphone | `nyu-backdrop` + `nyu` | `<Modal>` |
| 60 | Stats quotas par agent | quota-stats.jsx:223 (portal) | modal | From Usage › par agent | bureau + téléphone | `qs-backdrop` + `qs-panel` | `<Modal>` |
| 61 | Workflows durables | workflows-panel.jsx:64 | modal | Event (main.jsx ~11271) | bureau + téléphone | `modal-backdrop` + `section.modal` (inline style) | `<Modal>` |
| 62 | Téléchargement apps natives | mobile-setup.jsx:150 | modal | Native-app link | bureau + téléphone | `modal-backdrop` + `section.modal` | `<Modal>` |
| 63 | Scanner QR | mobile/qr-scanner.jsx:35 | fullscreen | Mobile pairing › scan | téléphone | `native-scan` | Caméra plein écran, hors gabarit |
| 64 | Approbation téléphone | connect-phone.jsx:35 (portal) | confirm | A phone pairing request | bureau | `modal-backdrop` + `modal nycp-modal` | `<Modal>` |
| 65 | Déverrouillage biométrique | native-biometric.jsx:137 | fullscreen | App start / lock | téléphone | `login-card nyauth-card biometric-unlock` | Écran de verrouillage, hors gabarit |
| 66 | « Noter Noyau » | native-app-prompts.jsx:20 (now `<Modal>`) | confirm | Automatic (store app) | téléphone | `ny-modal native-rating` | `<Modal>` |
| 67 | Confirm / prompt / alert générique | dialog-host.jsx:124 (now `<Modal>`, `className="ny-dialog"`) | confirm | `noyauConfirm` / `noyauPrompt` / `noyauAlert` | bureau + téléphone | `ny-modal-layer` + `ny-modal ny-dialog` | `<Modal>` |
| 68 | Aide | guide/help-center.jsx:69 (portal) | drawer / panel | « ? » / Plus › Aide | bureau + téléphone | backdrop (pointerdown) + `ny-help-panel` | Panneau d'aide, hors gabarit |
| 69 | Visite guidée | guide/tour.jsx:121 (portal) | popover (coach mark) | Help › tour | bureau + téléphone | `ny-tour` › `ny-tour-veil` + `ny-tour-bubble` | Bulle de visite, hors gabarit |
| 70 | Explorer le projet (carte) | agent-map.jsx:721 | modal | Agent map › Explorer | bureau | `amap-dialog-backdrop` + `amap-dialog` | `<Modal>` |
| 71 | Dialogues Skills (créer / supprimer / renommer) | skills-manager.jsx:81 (Dialog, used lines 243/248/378) | modal / confirm | Skills page | bureau + téléphone | `skills-dialog-backdrop` + `form.skills-dialog` | `<Modal>` |
| 72 | Menus Skills | skills-manager.jsx:324 and 749 | menu | « ⋯ » in Skills | bureau + téléphone | `skills-menu` | Surface commune (overlays.css) |
| 73 | Retirer le playbook | playbooks-view.jsx:425 | confirm | Playbooks › retirer | bureau + téléphone | `pb-dialog-backdrop` + `pb-dialog` | `<Modal>` |
| 74 | Éditeur d'automatisation | automations-settings.jsx:226 (portal) | modal | Settings › Automatisations | bureau + téléphone | `modal-backdrop nyt-layer` + `modal nyt nyt-modal` | `<Modal>` |
| 75 | Suivi (tableau / rapport) | project-tracking.jsx:95 and 127 (portals) | modal | Project › Suivi › open board / report | bureau + téléphone | `modal-backdrop tracking-(report-)backdrop` + `tracking-modal` / `tracking-report-viewer` | `<Modal>` |
| 76 | Aperçu de fichier | project-file-preview.jsx:204 (portal) | modal (phone full) | Click a file in project files | bureau + téléphone | `modal-backdrop project-file-preview-backdrop` + `modal project-file-preview-modal` | `<Modal>` |
| 77 | Menus fichiers projet (ajouter / plus / trier / déplacer) + dialogue dossier | project-files/project-files.jsx:473, 631, 651, 688, 710 | menu / popover | Buttons in the Files toolbar | bureau + téléphone | `pf-pop` › `pf-menu`; `project-files-move-menu`; `project-files-dialog pf-dialog` | Surface commune (overlays.css) |
| 78 | Notes: menu « ⋯ », lien, format | notes.jsx:56, notes.jsx:109, note-rich-editor.jsx:145 (portal) | menu / popover | Phone more menu / insert link / « Aa+ » | bureau + téléphone (56: téléphone) | `nyn-more-menu`, `nyn-picker`, `nyn-format-menu` | Surface commune (overlays.css) |
| 79 | Import / export notes | notes-import.jsx:324 | modal | Notes › Importer | bureau + téléphone | `nyi-backdrop` + `nyi` | `<Modal>` |
| 80 | Courses: modals | groceries.jsx:43 (Modal) | modal | Groceries page | bureau + téléphone | `gr-overlay` + `gr-modal(-wide)` | App Courses autonome, hors gabarit |
| 81 | Small menus: table, tag, select, Jira-unsafe | markdown-table.jsx:47; module-tracker.jsx:211; shell/menu-select.jsx:61; admin-center.jsx:229 | menu / dropdown / alertdialog | « ⋯ » table / custom tag / select / enabling unsafe mode | bureau + téléphone | `ny-table-menu`, `tracker-tag-menu`, `ny-menu-select-list`, `nyadm-unsafe` | Surface commune (overlays.css) |
| 82 | Share sheet entrant | share-sheet.jsx:91 (via share-host.jsx) | sheet | OS share into Noyau | bureau + téléphone | `share-sheet-backdrop` + `share-sheet` | `<Modal>` |

## Après

| Avant | Après |
|---|---|
| Six familles, ~25 jeux de styles de fenêtre | Un `<Modal>` (4 tailles) et une surface de menu commune (`src/design/overlays.css`) ; `.modal*`, `.ny-create-modal`, `.qs-panel`, `.nyu` et les règles mobiles associées supprimés (−1 800 lignes, +1 170) |
| Surtitres en capitales, titres 14 à 20 px | Pas de surtitre ; titre 17 px, sous-titre facultatif en gris |
| Deux verts, trois hauteurs de bouton | `.ny-btn` : 32 px au bureau, 44 px au téléphone ; principal toujours à droite (bureau) ou en bas pleine largeur (téléphone) ; danger `#c4373d` (4,9 : 1) |
| Cartes centrées ou pseudo-pages au téléphone | Feuille du bas avec poignée et glisser pour fermer (petites), plein écran avec safe-area (grandes) |
| Fond qui défile | `html.ny-modal-open` verrouille le défilement, le dock est masqué |
| Clavier iOS masquant le champ | La feuille remonte au-dessus du clavier (`visualViewport`, `--ny-kb`) |
| Escape et focus variables | Escape ferme la fenêtre du dessus seulement, Tab reste dedans, le focus revient à l'ouvreur (ou au déclencheur du menu disparu) |
| Menus hétérogènes | Rayon 10 px, même ombre, lignes de 32 px (44 px au téléphone) |
| Animation propre à chaque fenêtre | Fondu 160 ms, montée de feuille 240 ms ; rien avec `prefers-reduced-motion` |

## Reste discutable

- Carte des agents : la taille `lg` à hauteur fixe paraît vide avant le premier scan.
- Skills, renommer ou supprimer : environ 12 px de vide au-dessus du pied.
- Mémoire au téléphone : l'onglet « Contexte complet » déborde à droite (défilement horizontal des onglets) ; l'historique laisse un vide sous une liste courte.
- Aperçu d'image : « 100 % » affiché deux fois dans la barre (antérieur).
- Équipe et Nouvel agent reprennent encore les règles de champs de `views.css` via la classe `ny-create-modal` (styles de champs, pas de fenêtre).
- La palette garde sa surface propre (barre de recherche en haut, pas une fenêtre).
- Hors gabarit, volontairement : détail de tâche, dock Finances, voix, barre latérale, navigateur en mode flottant (non modal, pour discuter à côté), visionneuses, scanner QR, verrou biométrique, aide, visite guidée, courses.

## Décisions du fondateur (2 décembre 2026) et mise en œuvre

| Décision | Mise en œuvre |
|---|---|
| 1. Petites fenêtres au téléphone : garder la feuille du bas | Inchangé |
| 2. Confirmer avant de perdre une saisie | `<Modal dirty>` : fond, Échap, ×, glisser et les boutons `{ dismiss: true }` (Annuler) ouvrent une petite carte intégrée « Abandonner les modifications ? » (Continuer, focus par défaut / Abandonner). Échap sur la carte = Continuer. `useDirty(valeur)` compare à l'état d'ouverture. Branché sur : Nouvel agent, Modifier l'agent, Créer / Modifier le projet, Nouveau dossier, Nouvelle tâche, Nouveau fichier, Équipe, Automatisation, Skills (nouveau skill, fichier, dossier de rangement) |
| 3. Tiroirs sur la base commune | `<Modal variant="drawer">` : panneau pleine hauteur à droite au bureau, feuille ou plein écran (`phone="full"`) au téléphone ; même Tab, Échap, focus, verrou de défilement. `onEscape` laisse un tiroir consommer Échap d'abord (Git : menu, puis recherche, puis éditeur). Migrés : Git, navigateur intégré (le mode flottant reste non modal), sommaire des demandes (tiroir sous 900 px, ancré à côté du fil au-dessus) |
| 4. Données de démo réalistes | `src/demo/quota-stats-demo.js` (Qui consomme quoi : 4 périodes × 3 moteurs, sous-agents, graphique par jour, hors agent) et `src/demo/tracking-demo.js` (Orbit : deux tableaux, indicateurs, colonnes, décisions Go/Non enregistrées, rapports) ; textes anglais dans `demo-english.js` |

## Tests

| Commande | Résultat |
|---|---|
| `npm test` | 2327 réussis, 0 échec |
| `node scripts/i18n-check.mjs` | propre |
| `PW_PORT=5350 npx playwright test e2e/modal-base.spec.mjs` | 10 réussis : structure, aria, clavier, glisser sur le fond, empilement, texte anglais long, mouvement réduit, feuille, glisser pour fermer, plein écran, clavier iOS |
| `PW_PORT=5351 npx playwright test e2e/ergo-dialogues.spec.mjs` | toutes les familles × 1280 / 390 × sombre / clair × FR / EN : à l'écran, audit UI, Tab ×12 et Shift+Tab ×3 dans la fenêtre, Escape, retour du focus, clic extérieur |
| `creation-dialogs`, `git-accounts`, `git-panel` et les 28 autres specs touchées | réussis (`obsidian-sync` non lancé : ports 5361/5362 codés en dur, déjà occupés) |
| Décisions (2 décembre) : `npm test`, `i18n-check`, puis project-files*, guide*, git-panel, git-accounts, git-capture, ergo-dialogues, modal-base, creation-dialogs, claude-account-quotas, module-tracker-image, agent-conversation, project-modal, automations, skills-manager, project-mobile-header, project-optional-sections | 2354 unitaires réussis ; i18n propre ; 400 e2e réussis (4 sautés, conditionnels). modal-base couvre désormais la confirmation (fond, Échap, ×, Annuler ; carte en bas au téléphone) et le tiroir (bord droit pleine hauteur, plein écran au téléphone) |
