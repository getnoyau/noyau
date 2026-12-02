# Audit ergonomique · Réglages et Administration

Captures : 1280 et 390 px, thèmes noyau et light, FR et EN, menus ouverts, états vides et d'erreur. Garde-fou : `e2e/settings-ergo-audit.spec.mjs` (démo pour les Réglages, vrai serveur `startIsolatedNoyau` pour l'Administration) et `e2e/admin-ergo-audit.spec.mjs`.

## Réglages

| Section | Défaut constaté | Correction |
|---|---|---|
| Toutes | Bouton principal (`.primary`, `.nyr-primary`…) et « Supprimer… » rendus comme des boutons neutres : la règle générique des boutons (0,7,0) gagnait | Règles accent et danger à spécificité supérieure, une seule action principale par zone |
| Toutes | Lecteurs d'écran (1 px) signalés à tort par l'audit | `ui-audit` ignore les éléments ≤ 1 px |
| Runners, Passerelle, API, Automatisations (sections « nues ») | En-tête répété (titre en double), boutons d'en-tête décalés, marges différentes des autres sections | Bandeau d'en-tête unique aligné sur les lignes de réglage, titre interne masqué, actions groupées à droite ; colonne pleine largeur au téléphone |
| Passerelle, Runners | Onglets bruts sans état actif visible | Contrôle segmenté (fond, bordure, onglet actif marqué) ; pleine largeur au téléphone |
| Agents | Interrupteurs maison différents d'une ligne à l'autre | Composant partagé `SettingSwitch` (`src/shell/setting-switch.jsx`) |
| Comportement des agents | Après la refonte de main (compactage forcé désactivé par défaut, seuil sous la description) : l'interrupteur flottait entre la description et le champ de seuil | Interrupteur aligné sur le titre quand le seuil s'affiche |
| Comportement des agents (téléphone) | Champ de seuil de 32 px, sous la cible tactile | 40 px au téléphone |
| Comportement des agents | Les trois lignes à interrupteur apparaissaient l'une après l'autre au-dessus de « Historique » (contenu qui saute) et disparaissaient sans message si leur chargement échouait | Ligne d'attente à la même place, puis message d'erreur dans la ligne |
| Comportement des agents | Seuil vide ou hors limites envoyé au serveur (refus) | Valeur enregistrée rétablie |
| Agent Noyau permanent | Pour un membre : interrupteur grisé sans explication | « Réglé par un administrateur. », comme les deux autres lignes |
| Démo | Compactage activé par défaut en démonstration | Désactivé, seuil 200 k, comme le produit |
| Fils | `select` natif pour le délai de rappel ; croix des pastilles à 16 px | `MenuSelect` ; croix `.ny-chip-remove` 22 px (40 px au téléphone) |
| Comptes et moteurs | Lignes moteurs et formulaire de compte hors jetons de design (34/38 px, couleurs codées) | Jetons `--ny-*`, champ 32 px (40 px au téléphone), liste vide masquée |
| Mon compte | « Ajouter cet appareil » dessinait un bouton d'interrupteur par-dessus son texte | Bouton `ghost` |
| Appareil | Textes de l'application mobile en français en EN, badge « Non publiée » brut | Chaînes traduites, badge discret |
| Aide | Bloc de démarrage sans marge alignée sur les lignes | Marges et séparateur alignés sur la section |
| Apparence (téléphone) | Boutons de segment et pastilles qui débordent en EN | Segments à largeur égale avec ellipse, pastilles réparties |
| Machine, Notifications | Chaînes non traduites | `tr()` + en/es/de |

## Administration

| Section | Défaut constaté | Correction |
|---|---|---|
| Sécurité | Case à cocher brute « Échecs seulement » ; issues et motifs en français en EN | `SettingSwitch` ; libellés traduits |
| Sécurité (téléphone) | Badge seul sur sa ligne au-dessus de chaque tentative | Badge et heure à droite, identifiant et motif à gauche |
| Stockage | « Mode veille éco » affiché comme bouton principal « Activé » | Interrupteur |
| Stockage, Vue d'ensemble | Unités « Go/Mo » en anglais | Unités suivant la langue (GB/MB) |
| Journal | Double marge intérieure (règle des sections nues appliquée aux cartes admin) | Les cartes admin gardent leur propre bandeau |
| Accès depuis l'extérieur | Cartes de mode collées au bord haut (padding écrasé) | Cartes exclues de la règle générique des boutons |
| Vue d'ensemble (téléphone) | Bannière de mise à jour collée au bord ; descriptions d'en-tête plus grandes que les autres | Bannière exclue de la règle générique ; descriptions en `text-sm` |
| Moteurs | Bouton désactivé « Tous les moteurs sont à jour » isolé sur sa ligne | Masqué quand rien n'est à mettre à jour |
| Moteurs (vrai serveur) | 13 moteurs sur 2 colonnes : Ollama seul sur la dernière ligne | Dernier moteur impair sur toute la ligne |
| Ollama | En-têtes du tableau décalés des valeurs ; au téléphone, 4 lignes de méta par modèle | Colonne d'action fixe ; une ligne de méta au téléphone |
| Comptes | Champ « Agents simultanés » tronquait « Sans limite » | Champ élargi |
| Noyau Home, Ollama (démo) | Panneaux vides en démonstration | Réponses de démonstration réalistes |

## Restes connus (hors périmètre ou à arbitrer)

Aucun : les quatre restes (visite guidée en double dans Aide, « Réglages · Application », préréglages de rappel stockés en français, outil MCP tronqué dans Runners) sont corrigés, mesures dans `docs/audits/ergo-leftovers.md`.
