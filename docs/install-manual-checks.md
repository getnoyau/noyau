# Vérifications manuelles avant sortie (macOS, Windows)

Linux (Ubuntu 22/24, Debian 12, Fedora, Arch, openSUSE ; systemd ou non ; compte avec sudo, root, sans sudo ; réseau lent), Docker, `docker compose` et `npx` sont éprouvés automatiquement de bout en bout, mise à jour et désinstallation comprises (`scripts/install-matrix/run.sh`, job « Banc » de `.github/workflows/install.yml`). macOS et Windows ne le sont qu'en partie : le job macOS de la CI fait l'installation réelle, le job Windows n'analyse que `install.ps1` (pas de WSL2 sur les machines GitHub). Cocher chaque point ; noter le message exact en cas d'échec.

Tant que le dépôt public n'existe pas, remplacer l'adresse `raw.githubusercontent.com/getnoyau/noyau/main/...` par celle où le script est servi, et fixer `NOYAU_REPO` sur le dépôt git correspondant.

## Windows 10 (2004+) ou 11

Sur un PC sans WSL si possible (sinon : sans distribution « Ubuntu »). PowerShell **non administrateur**.

| # | Action | Attendu |
|---|---|---|
| 1 | `irm https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.ps1 \| iex` | Demande d'administrateur, installation de WSL2 et Ubuntu, invite à redémarrer |
| 2 | Refuser la demande d'administrateur (essai séparé) | Message « Installation de WSL refusée… », pas de trace rouge illisible |
| 3 | Redémarrer, ouvrir « Ubuntu », créer l'utilisateur Linux, relancer la commande | `sudo` demande le mot de passe Linux ; « Redémarrage de WSL pour activer systemd » puis l'installation reprend seule |
| 4 | Fin de l'installation | Le navigateur ouvre `http://localhost:4242/?view=setup` ; l'assistant s'affiche |
| 5 | Menu Démarrer → « Noyau » | Ouvre `http://localhost:4242` |
| 6 | Se déconnecter de Windows puis se reconnecter (ou redémarrer) | **Aucune fenêtre noire** ne reste ouverte ; `http://localhost:4242` répond sous une minute |
| 7 | Dans Ubuntu : `noyau doctor` | ✓ Serveur, ✓ service ; seul ✗ admis : aucun moteur connecté |
| 8 | Dans Ubuntu : `systemctl --user status noyau` | `active (running)` |
| 8 b | Assistant : créer le premier compte, se déconnecter, se reconnecter | Compte créé ; connexion acceptée |
| 8 c | Une release plus récente publiée : Administration > Mise à jour → « Mettre à jour » | Progression jusqu'au bout, nouvelle version affichée, compte toujours là |
| 9 | Depuis le téléphone, même Wi-Fi : QR de l'assistant | Page de connexion (sinon noter : pare-feu Windows / réseau WSL en NAT) |
| 10 | App de bureau `Noyau-<v>-setup-x64.exe` | SmartScreen « Informations complémentaires → Exécuter quand même » ; l'app trouve le serveur local |
| 11 | `$env:NOYAU_UNINSTALL = "1"; irm …/install.ps1 \| iex` | Noyau retiré dans WSL, tâche « Noyau (WSL) » et raccourci retirés ; `~/.noyau/data` conservé |
| 12 | Distribution en WSL 1 (si disponible) | Message « Ubuntu tourne en WSL 1… », rien d'installé |

À noter aussi : accents des messages lisibles dans la console (sinon : `install.ps1` sans BOM lu en ANSI par Windows PowerShell 5.1), version de Windows (`winver`), version de WSL (`wsl --version`), Docker Desktop présent ou non (`wsl --shutdown` à l'étape 3 l'arrête un instant).

## macOS (Apple Silicon et Intel si possible)

Compte utilisateur standard, Homebrew installé ou non (deux essais si possible).

| # | Action | Attendu |
|---|---|---|
| 1 | Sans Homebrew : `curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh \| bash` | Arrêt clair « Homebrew est requis… brew.sh » |
| 2 | Sans outils Xcode (rare : Homebrew les installe) : même commande | Avertissement « outils en ligne de commande Xcode absents » ; noter si une compilation échoue ensuite |
| 3 | Installation complète | Se termine, ouvre le navigateur sur l'assistant ; aucun `sudo` hors Homebrew |
| 4 | Nouveau terminal zsh : `noyau doctor` | Commande trouvée ; ✓ Serveur, ✓ service LaunchAgent |
| 5 | `launchctl print gui/$(id -u)/dev.noyau.server \| head` | `state = running` |
| 5 b | Assistant : créer le premier compte, se déconnecter, se reconnecter | Compte créé ; connexion acceptée |
| 5 c | Une release plus récente publiée : `noyau update` dans un nouveau terminal, puis la même chose depuis Administration > Mise à jour | Nouvelle version servie (`noyau version`), service relancé par launchd, compte toujours là |
| 6 | Redémarrer le Mac, attendre une minute | `http://localhost:4242` répond sans rien lancer |
| 7 | Télécharger `https://localhost:4243/noyau-ca.cer`, l'ouvrir, le marquer « Toujours approuver » dans Trousseaux | Safari ouvre `https://localhost:4243` sans avertissement |
| 8 | App de bureau `.dmg` → Applications, puis Réglages Système → Confidentialité et sécurité → « Ouvrir quand même » | Gatekeeper accepte après confirmation ; l'app se connecte au serveur local |
| 9 | `noyau uninstall --yes` | LaunchAgent retiré (`~/Library/LaunchAgents/dev.noyau.server.plist` absent), commande `noyau` et ligne `# noyau: PATH` de `~/.zshrc` retirées, données conservées |
| 10 | `noyau uninstall --yes --purge` (après réinstallation) | `~/.noyau` supprimé ; plus rien sur le port 4242 |

Ce que l'installeur ajoute globalement et comment le retirer : paquets Homebrew `tmux`, `git`, `node` (`brew uninstall …`), outils Xcode (laissés). Le reste est dans `~/.noyau`, `~/.local/bin/noyau` et le LaunchAgent, retirés par `noyau uninstall`.
