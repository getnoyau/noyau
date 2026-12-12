# FAQ

Des réponses courtes aux questions les plus fréquentes. Chaque réponse renvoie à la page qui donne le détail.

## Où sont mes données ?

Sur votre machine. Comptes, réglages, conversations, notes, tâches, fichiers partagés et clés d'accès tiennent dans un seul dossier de données (`~/.noyau/data` avec l'installeur). Le code de vos projets reste dans ses dépôts Git. Vos agents parlent aux fournisseurs d'IA que vous connectez (Anthropic, OpenAI, Google et d'autres), selon leurs conditions, ou à des modèles locaux via Ollama. Voyez [Sauvegardes](backups.md).

## Noyau envoie-t-il de la télémétrie ?

Non. Pas de compte chez nous, pas de statistiques d'usage, pas de publicité, pas de traceurs. Le code de la version que vous utilisez est ouvert : Réglages > Général > « Code source » y mène.

## Quels moteurs Noyau prend-il en charge ?

Claude Code, Codex et Antigravity sont intégrés. Noyau peut aussi lancer Gemini CLI, OpenCode, Cursor, GitHub Copilot CLI, Grok Build, Kiro CLI, Pi, n'importe quel agent ACP ou une commande personnalisée. Les administrateurs choisissent les moteurs autorisés dans Administration > Moteurs.

## Faut-il payer l'IA en plus ?

Noyau ne revend aucun accès. Il pilote les agents en ligne de commande que vous utilisez déjà, avec vos propres abonnements ou clés d'API. Avec une machine assez puissante, vous pouvez aussi faire tourner des modèles locaux avec Ollama, sans coût par message.

## Combien coûte Noyau ?

Le logiciel est gratuit et complet, sous licence AGPL-3.0. Les offres payantes couvrent seulement ce qui coûte à faire tourner ou à garantir : le relais hébergé et les notifications de Noyau Connect (pas encore ouvert) et une licence commerciale pour les entreprises. Rien de ce qui est gratuit aujourd'hui ne deviendra payant.

## Que change la licence AGPL pour moi ?

Vous pouvez utiliser, modifier et héberger Noyau pour vous, votre famille ou votre entreprise, gratuitement. Si vous le modifiez et le mettez à disposition d'autres personnes par le réseau, vous devez partager vos changements sous la même licence. Bâtir un produit propriétaire ou un service hébergé fermé sur Noyau demande la licence commerciale, qui lève cette obligation. Le nom et le logo relèvent d'une politique de marque : les forks sont bienvenus sous un autre nom.

## Sur quels systèmes fonctionne-t-il ?

| Système | Remarques |
|---|---|
| Linux | Prise en charge complète, service `systemd --user` |
| macOS | Service LaunchAgent, Homebrew doit être présent |
| Windows 10 (2004+) ou 11 | Via WSL2 ; l'installeur met en place WSL2 et Ubuntu si besoin |
| Tout système avec Node 22.13+, git et tmux | `npx github:getnoyau/noyau start` |
| Serveur | Docker ou `docker compose` |

Voyez [Installation](install.md).

## Le bac à sable marche-t-il partout ?

Non. Le bac à sable par membre demande Linux avec les espaces de noms utilisateur (`bwrap`). Sous macOS, Windows ou dans un conteneur sans espaces de noms, il n'y a pas de bac à sable : ne donnez les droits d'agent qu'à des membres de confiance. Les agents des administrateurs tournent hors du bac à sable, sauf si vous activez « Isoler mes propres agents » (Réglages > Administration > Sécurité) ou si vous le choisissez pour un projet. Voyez [Sécurité multi-utilisateurs](securite-multi-utilisateurs.md).

## Comment Noyau gère-t-il plusieurs comptes et moteurs ?

Vous pouvez connecter plusieurs comptes d'un même moteur (comme Claude ou Codex) et régler par profil le comportement lorsqu'un quota est atteint : rester sur le compte actuel, passer à un autre compte configuré du même moteur, ou basculer vers un autre moteur tout en conservant la mémoire partagée de l'agent.

## Puis-je utiliser Noyau depuis mon téléphone ?

Oui. Ouvrez Noyau dans le navigateur du téléphone ou utilisez l'application : mêmes agents, mêmes conversations, et une notification quand un agent vous attend. À la maison, scannez le QR code affiché par `noyau qr` ou par l'assistant d'installation. Hors de chez vous, utilisez WireGuard, Tailscale, un tunnel ou un reverse proxy, sans frais. Voyez [Accès à distance](remote-access.md).

## Puis-je utiliser des modèles locaux ou travailler hors ligne ?

Les moteurs dans le cloud ont besoin des serveurs de leur fournisseur. Pour les modèles locaux, Administration > Ollama gère les modèles Ollama servis par votre machine. Ils sont proposés aux agents OpenCode et à la [Passerelle de modèles](gateway.md), pour que d'autres outils locaux s'en servent aussi. Les modèles locaux demandent plus de mémoire que les agents dans le cloud.

## Comment mettre à jour ?

Lancez `noyau update` : la commande récupère la nouvelle version, installe les dépendances, reconstruit l'interface et relance le service. Les moteurs se mettent à jour dans Administration > Moteurs, et aussi automatiquement quand aucun agent ne travaille. Voyez [Mises à jour](updates.md).

## Comment désinstaller Noyau ?

```bash
noyau uninstall           # retire le service, la commande et l'application ; garde vos données
noyau uninstall --purge   # supprime aussi le dossier de données
```

Ajoutez `--yes` pour passer la confirmation dans un script. Un dossier que l'installeur n'a pas créé, comme un clone de développement, n'est jamais supprimé. Sous Windows, définissez `$env:NOYAU_UNINSTALL = "1"` puis lancez la même commande `irm ... | iex` que pour l'installation ; WSL et Ubuntu restent en place.

## J'ai perdu le code d'installation. Que faire ?

Tant que le compte administrateur n'existe pas, le code est affiché dans le terminal où Noyau a démarré et conservé dans le fichier `setup-code` du dossier de données. `noyau open --setup` rouvre l'écran de premier lancement. Avec Docker, lancez `docker compose logs noyau`. Voyez [Premier lancement](first-run.md).

## Quelle interface pour piloter Claude Code et Codex depuis mon téléphone ?

Installez Noyau sur votre machine Linux, macOS ou Windows (WSL2), scannez le QR code affiché par `noyau qr`, ajoutez l'application web à l'écran d'accueil et connectez-vous via WireGuard, Tailscale ou un tunnel Cloudflare. Noyau transforme les sessions `tmux` en conversations adaptées au tactile avec cartes d'outils, diffs Git, déverrouillage biométrique (passkeys) et notifications push. Voyez [Accès à distance](remote-access.md).

## Que se passe-t-il quand Claude Code ou Codex atteint son quota ?

Si vous connectez plusieurs comptes d'un même moteur dans **Réglages**, Noyau surveille les fenêtres de 5 h et 7 jours et déplace automatiquement l'agent vers le compte suivant dans le même fil. S'il n'en reste plus, un clic bascule l'agent sur un autre moteur (par exemple Codex ou Gemini CLI) tout en lui faisant relire sa mémoire partagée. Voyez [Mémoire des agents](agent-memory.md).

## Quelle différence entre Noyau, Open WebUI, T3 Code et LibreChat ?

Open WebUI et LibreChat sont avant tout des interfaces de chat web sur API ou Ollama, tandis que T3 Code est une application MIT sans regroupement ni bascule automatique de comptes intégrés. Noyau est un centre de contrôle auto-hébergé (AGPL-3.0) pour les CLI d'agents dans `tmux`, réunissant bascule de quota, mémoire commune inter-moteurs, bac à sable Linux `bwrap` par membre, notes/tâches/fichiers et passerelle `/v1`. Voyez [Pourquoi Noyau](why-noyau.md).
