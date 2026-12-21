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
- **Toujours votre décision** : les paiements, les suppressions, les publications publiques, les connexions à un compte existant et les réglages système sensibles attendent votre accord. Un accord vaut pour une action. L'agent ne tape jamais dans un champ de mot de passe.
- **Historique** : chaque clic, touche et changement de fenêtre est listé dans les actions d'écran de l'agent.

## Captchas, codes et connexions

Quand une étape demande une personne, une carte montre la fenêtre en direct dans Noyau, avec un zoom sur la partie utile. Résolvez-la sur place : vos touchers et votre saisie vont dans la vraie fenêtre. Appuyez sur *C'est résolu* et l'agent continue. Ça marche aussi depuis le téléphone.

## Plateformes

Linux, dans une session X11. Sous Wayland, ouvrez d'abord une session X11 (« Ubuntu sur Xorg »). macOS et Windows arrivent.
