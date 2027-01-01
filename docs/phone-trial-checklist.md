# Essai de l'app sur un vrai téléphone

Cinq minutes de gestes, sur iPhone puis sur Android. L'attente de la veille longue ne compte pas.

## Avant de commencer

- Aucune compilation signée ni envoi à un store sans l'accord du fondateur.
- Le Mac et l'app du téléphone sont en 0.398.0 ou plus.
- Le Mac et le téléphone sont sur le même Wi-Fi, VPN coupé sur le téléphone.
- Noyau démarre avec la session du Mac (`noyau service status`) et la dictée est installée.
- Android : si la nouvelle app est signée par une autre clé que l'app installée, il faut désinstaller, ce qui efface les notes et tâches pas encore envoyées.
- L'étape 1 demande une app pas encore reliée. Sur une app déjà reliée, la noter « non essayée ».

## Les étapes

| # | Geste | Ce que tu dois voir |
|---|---|---|
| 1 | Ouvre l'app, accepte l'accès au réseau local, touche la ligne de ton Mac. Sur le Mac : Réglages, Mon compte, Connecter un téléphone, saisis les 3 derniers chiffres. | « Autorise ce téléphone sur ton Noyau » avec 6 chiffres, puis l'app est connectée, agents visibles. |
| 2 | Ouvre un agent, touche le micro, accepte la demande, dis une phrase. | « À l'écoute… », puis tes mots. Arrête la dictée. |
| 3 | Dans les réglages du téléphone, refuse le micro à Noyau, rouvre l'app, touche le micro. | Un message d'erreur, aucune écoute, l'app reste utilisable. Note le texte exact : il n'a pas été vérifié. Remets l'accès. |
| 4 | Affiche le terminal de l'agent, ouvre le clavier, tape `pwd` puis Entrée. | La commande part et la réponse de l'agent s'affiche. |
| 5 | Redémarre le Mac et ouvre la session. Laisse l'app ouverte. | « Noyau ne répond pas », puis retour tout seul, sans nouvel appairage. Les agents arrêtés par le redémarrage peuvent rester à relancer. |
| 6 | Passe le téléphone en 4G (ou sur un autre Wi-Fi), attends 20 s, reviens au Wi-Fi. | Hors du réseau : « Noyau ne répond pas » ou « Serveur injoignable ». Au retour : reconnexion seule en moins de 30 s. |
| 7 | Verrouille le téléphone au moins 30 minutes, déverrouille, retape `pwd`. | L'app revient sur le même écran et répond en moins de 30 s. |

À aucune étape l'écran ne doit dire que l'identité de l'ordinateur a changé (« This computer's identity has changed » ou « identité différente »). Si c'est le cas, arrête-toi et ne réappaire pas avant d'avoir envoyé la capture.

## Si une étape échoue

Relève toujours le numéro de l'étape, l'heure à la minute, une capture d'écran, le modèle du téléphone, sa version du système et celle de Noyau.

| Étape | À relever en plus |
|---|---|
| 1 | L'adresse affichée sur la ligne du Mac, le message du téléphone, et si la demande est apparue sur le Mac. |
| 2, 3 | L'état de l'autorisation Micro dans les réglages du téléphone. |
| 4 | Si la conversation du même agent répond encore. |
| 5 | La sortie de `noyau doctor` et l'adresse IP du Mac avant et après. |
| 6 | Le réseau quitté et rejoint, et le temps attendu. |
| 7 | La durée de la veille et le mode économie d'énergie. |

Journaux, avec l'heure relevée :

| Où | Comment |
|---|---|
| Mac | `~/Library/Logs/noyau.log` |
| iPhone, branché au Mac | app Console, choisir l'iPhone, filtrer le processus `App` |
| Android, branché avec le débogage USB | `adb logcat -d -s Capacitor Capacitor/Plugin` |

Avant d'envoyer un extrait de journal, retire tout jeton ou code d'appairage.
