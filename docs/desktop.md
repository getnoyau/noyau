# App de bureau (macOS, Windows, Linux)

Client Electron dans `apps/desktop/app`. Il **n'embarque pas le serveur** : le serveur a besoin de tmux et de modules natifs (node-pty, sharp) et tourne sous macOS, Linux ou WSL2. L'app se connecte à une instance locale ou distante.

## Ce que fait l'app

| Fonction | Détail |
|---|---|
| Connexion | Cherche `https://localhost:4242` puis `http://localhost:4242` ; sinon, saisie d'une adresse (serveur distant, Tailscale, LAN). Serveurs récents mémorisés. |
| Démarrage local | Bouton « Démarrer Noyau » : `noyau start` (macOS, Linux) ou réveil de WSL (Windows). |
| Certificats | Auto-signé accepté pour localhost uniquement ; serveur distant : empreinte affichée, confirmée puis épinglée. |
| Alertes | Notification native quand un agent attend ou a terminé ; clic = ouvre l'agent. Badge du Dock ou de la barre des tâches = agents en attente. |
| Système | Une seule instance, barre système (Windows, Linux), fermeture = réduction, raccourci global `Ctrl/Cmd+Alt+N`, lancement à l'ouverture de session (menu). |
| Liens | `noyau://session/<id>`, `noyau://view/<vue>`, `noyau://connect?server=<url>`. |

## Construire

| Cible | Commande | Sortie (`apps/desktop/app/dist/`) |
|---|---|---|
| Windows, depuis Linux ou macOS | `apps/desktop/app/scripts/build-win-docker.sh` (Docker, image `electronuserland/builder:wine`) | `Noyau-<v>-setup-x64.exe`, `-setup-arm64.exe`, `-portable.exe` |
| Windows, sur Windows | `cd apps/desktop/app && npm ci --include=dev && npm run dist:win` | idem |
| macOS (sur un Mac) | `apps/desktop/app/scripts/build-mac.sh` | `Noyau-<v>-mac-arm64.dmg`, `mac-x64.dmg` et leurs `.zip` |
| Linux | `cd apps/desktop/app && npm ci --include=dev && npm run dist:linux` | `.AppImage` |
| CI | Actions → « App de bureau » → Run workflow (ou tag `v*`) | artefacts `noyau-mac`, `noyau-windows` |

La version des paquets desktop vient toujours du `package.json` racine (injectée par `apps/desktop/app/scripts/build.mjs` via `-c.extraMetadata.version`) ; `apps/desktop/app/package.json` est gardé synchronisé pour la lecture directe. Icônes régénérables : `npm run icons` (depuis `apps/web/public/icon.svg`).

## Installer

**Prérequis : le serveur Noyau** (`docs/install.md`) sur la même machine, ou une adresse de serveur joignable.

Installeurs : [getnoyau.com/fr/telecharger](https://getnoyau.com/fr/telecharger/) (onglet de votre système) ou les [releases GitHub](https://github.com/getnoyau/noyau/releases), avec `SHA256SUMS`. Chaque tag `v*` construit et attache tous les paquets (workflow `Release`) ; le site pointe seul vers la dernière release qui les porte.

### Linux
1. Installer le serveur avec `install.sh`.
2. `chmod +x Noyau-<v>-linux-x86_64.AppImage`, puis l'ouvrir.

### Windows
1. Installer Noyau dans WSL2 avec `install.ps1`.
2. Lancer `Noyau-<v>-setup-x64.exe` (ou `-arm64` sur un PC ARM ; `-portable.exe` sans installation).
3. SmartScreen (app non signée) : « Informations complémentaires » → « Exécuter quand même ».

### macOS
1. Installer le serveur avec `install.sh`.
2. Ouvrir le `.dmg`, glisser Noyau dans Applications.
3. Premier lancement (app non notarisée) : macOS dit ne pas pouvoir vérifier Noyau, cliquer « OK ». Ouvrir ensuite Réglages Système → Confidentialité et sécurité, descendre jusqu'à « Noyau a été bloqué » et cliquer « Ouvrir quand même » (depuis macOS 15, clic droit → Ouvrir ne suffit plus). Alternative en terminal : `xattr -dr com.apple.quarantine /Applications/Noyau.app`.

## Signature (plus tard)

Aucun secret dans le dépôt. À ajouter dans les secrets GitHub du dépôt quand ils sortiront du coffre :

| Secret | Usage |
|---|---|
| `CSC_LINK`, `CSC_KEY_PASSWORD` | Certificat Developer ID Application (.p12 en base64) |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarisation |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Certificat de signature Windows (optionnel) |

Avec `CSC_LINK` défini, la config bascule seule en signature réelle et runtime renforcé ; il reste à passer ces secrets en `env:` dans `.github/workflows/desktop.yml` et à ajouter `notarize: true` dans `mac`.
