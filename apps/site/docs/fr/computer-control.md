# Contrôle de l'ordinateur

Un agent peut utiliser l'écran, la souris et le clavier de cet ordinateur quand un navigateur ne suffit pas : n'importe quelle application, les sélecteurs de fichiers, les boîtes de dialogue et les réglages du système. C'est désactivé par défaut.

## L'activer

- **Pour un agent** : dans ses réglages, activez *Contrôler l'écran de cet ordinateur*.
- **Pour un projet** : dans les réglages du projet, *Contrôle de l'ordinateur* vaut pour tous ses agents. Le réglage d'un agent l'emporte.
- Quand un agent a besoin de l'écran et que c'est désactivé, une carte vous le demande : *Activer* ou *Pas maintenant*.

## Deux modes

| Mode | Ce qui se passe |
|---|---|
| Supervisé | L'agent montre son plan et attend votre accord. Ensuite, chaque action s'affiche 3 secondes avant d'avoir lieu. |
| Autonome | L'agent déroule tout le plan. Seuls les captchas, les codes, les mots de passe et les cartes d'accord l'interrompent. |

## Vous gardez la main

- **Suivre en direct** : le panneau *Écran* de l'agent montre l'écran et la prochaine action, sur l'ordinateur comme sur le téléphone.
- **Reprendre l'écran** : bougez la souris ou appuyez sur une touche, ou utilisez *Reprendre*. L'agent attend que vous *rendiez la main*.
- **Tout arrêter** : *Arrêter* dans Noyau, ou `Ctrl+Alt+Échap` sur l'ordinateur. L'agent ne peut plus utiliser l'écran tant que vous ne le réactivez pas.
- **Toujours votre décision** : les paiements, les suppressions, les publications publiques, les connexions à un compte existant, les réglages système sensibles, ainsi que l'arrêt, le redémarrage ou la déconnexion attendent votre accord. Un accord vaut pour une action. L'agent ne tape jamais dans un champ de mot de passe.
- **Historique** : chaque clic, touche et changement de fenêtre est listé dans les actions d'écran de l'agent.

## Captchas, codes et connexions

Quand une étape demande une personne, une carte montre la fenêtre en direct dans Noyau, avec un zoom sur la partie utile. Résolvez-la sur place : vos touchers et votre saisie vont dans la vraie fenêtre. Appuyez sur *C'est résolu* et l'agent continue. Ça marche aussi depuis le téléphone.

## Plateformes

| Système | Contrôle de l'ordinateur |
|---|---|
| Linux, session X11 | Fonctionne |
| Linux, GNOME sous Wayland | Fonctionne avec l'extension GNOME de Noyau, version 6 ou ultérieure |
| Linux, autres bureaux Wayland | Non pris en charge : ouvrez une session X11 |
| macOS 14 ou ultérieur | Fonctionne avec l'application Noyau Screen Helper |
| Windows, installation habituelle (WSL2) | Fonctionne, essayé sur une machine virtuelle Windows 11 seulement |

### macOS

macOS donne l'accès à l'écran à une application à part, Noyau Screen Helper : ni le serveur ni les terminaux de vos agents ne l'ont. Installez-la dans *Réglages > Comportement des agents > Contrôle de l'ordinateur*, qui vous guide pas à pas, ou avec `noyau screen-helper install`. Autorisez-la dans **Accessibilité** et **Enregistrement de l'écran** (Réglages Système) ; **Surveillance de l'entrée** est recommandée. Quand la version ne propose pas d'application signée, elle est compilée sur votre Mac, ce qui demande les outils en ligne de commande de Xcode. Sous macOS, le raccourci qui arrête tout est `Ctrl+Option+Échap`.

### Windows

L'installateur Windows fait tourner Noyau dans WSL2. Noyau pilote l'écran de Windows en lançant un programme PowerShell côté Windows (l'interopérabilité de WSL). Il n'ouvre aucun port réseau et refuse de travailler en administrateur (cela arrive quand WSL a d'abord été ouvert depuis une fenêtre administrateur). Il vous laisse l'écran verrouillé, les demandes d'administrateur (UAC), les fenêtres lancées en administrateur et les mots de passe. Il a été essayé sur une machine virtuelle Windows 11, pas encore sur un PC physique.

- **Ouvrez une session Windows et laissez Noyau démarrer WSL.** Sa tâche planifiée le fait à l'ouverture de session. Si quelque chose sans bureau a démarré WSL en premier (SSH, un service, une tâche qui tourne hors session), Noyau peut ne pas voir l'écran : redémarrez Windows et ouvrez une session.
- **L'ouverture d'une page web n'est pas encore prouvée.** Noyau demande à Windows de l'ouvrir dans votre navigateur par défaut, et Windows ne dit pas s'il l'a fait : l'agent est prié de vérifier avec une capture d'écran.
- **L'interopérabilité doit rester active** (`[interop] enabled=true` dans `/etc/wsl.conf`, la valeur par défaut).
- **Ce que les cartes d'approbation ne couvrent pas.** Tant que l'interopérabilité est active, tout agent dans WSL peut déjà lancer des programmes Windows de lui-même, avec ou sans le contrôle de l'ordinateur. Les cartes guident les agents qui suivent les règles ; elles n'arrêtent pas un agent hostile.
- Le raccourci qui arrête tout est `Ctrl+Alt+Échap`. Après lui, le programme Windows refuse de lui-même toute saisie, même si Noyau est bloqué.

### Arrêt, redémarrage et déconnexion sous X11

Un agent a besoin de votre accord pour confirmer ces choix dans GNOME, XFCE, LXQt, MATE et Cinnamon. KDE n'est pas testé.

Sous MATE, la boîte de dialogue se confirme toute seule après 60 secondes ; Cinnamon fait de même quand son compte à rebours automatique est activé, ce qui n'est pas le cas par défaut. Noyau ne voit pas l'entrée de menu qui l'ouvre. Quand un agent l'ouvre sans votre accord, Noyau la ferme aussitôt et demande à l'agent de vous interroger d'abord. Si vous voyez cette boîte de dialogue sans l'avoir demandée, appuyez sur `Échap`.

### GNOME sous Wayland

Il faut les paquets `python3-gi`, `gir1.2-atspi-2.0`, `gir1.2-gst-plugins-base-1.0` et `gstreamer1.0-pipewire` (noms sur Ubuntu et Debian).

1. Sur l'ordinateur dont les agents utiliseront l'écran, lancez cette commande en tant qu'utilisateur du bureau, sans `sudo` :

   ```bash
   bash ~/.noyau/app/apps/server/screen-control/drivers/wayland/install-extension.sh
   ```

   Si Noyau est installé dans un autre dossier, remplacez `~/.noyau/app` par celui-ci.
2. Déconnectez-vous puis reconnectez-vous : GNOME ne charge une nouvelle extension qu'à la connexion.
3. La première fois qu'un agent ouvre l'écran, GNOME vous demande de le partager : acceptez.

Relancez la commande, puis déconnectez-vous et reconnectez-vous, quand Noyau indique que l'extension est trop ancienne. Le bouton d'arrêt de GNOME dans la barre du haut arrête aussi le contrôle de l'ordinateur.

L'utilisation de plusieurs écrans sous Wayland n'est pas encore éprouvée : l'agent ne voit et n'utilise qu'un seul écran, celui du haut à gauche parmi ceux que vous partagez. Les applications installées en snap n'ont pas encore été testées sous Wayland.
