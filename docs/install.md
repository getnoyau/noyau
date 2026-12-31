# Installer Noyau

## En une commande

| Système | Commande |
|---|---|
| Linux, macOS | `curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh \| sh` |
| Windows 10 (2004+) ou 11 | `irm https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.ps1 \| iex` (PowerShell) |
| Tout système avec Node 22.13+, git et tmux | `npx github:getnoyau/noyau start` (`npx noyau start` une fois le paquet publié sur npm ; sans service, données dans `~/.noyau/data`) |
| Serveur (Docker) | `curl -fsSL https://getnoyau.com/compose.yml -o compose.yml && docker compose up -d`, ou l'image seule (voir plus bas) |

À la fin, l'installeur affiche le temps d'installation, ouvre le navigateur sur l'écran de premier lancement (création du compte administrateur, code à usage unique passé dans le fragment `#setup-code=`), puis affiche un QR code à scanner avec le téléphone.

## Ce que fait l'installeur

- Prérequis installés via apt, dnf, pacman, zypper ou brew : git, tmux, curl, openssl, outils de compilation ; Node 22 via nvm sous Linux, Homebrew sous macOS (doit être présent).
- Application dans `~/.noyau/app`, données dans `~/.noyau/data`, commande `noyau` dans `~/.local/bin` (ajouté au PATH du shell).
- Moteurs : si ni Claude Code ni Codex n'est présent, propose de les installer (`--engines claude,codex` pour choisir sans question, `--no-engines` pour passer). Le guide Mise en route a aussi un bouton « Installer » par moteur, puis la commande de connexion au compte.
- HTTPS : certificat local créé au premier démarrage (`~/.noyau/data/tls`), autorité téléchargeable sur `/noyau-ca.cer` pour le téléphone. Accès hors du Wi-Fi (WireGuard, Tailscale, Cloudflare Tunnel) : guide Mise en route, étape « Accès à distance ».
- Service : `systemd --user` sous Linux (avec `loginctl enable-linger`), LaunchAgent `dev.noyau.server` sous macOS, tâche planifiée « Noyau (WSL) » sous Windows. Sans systemd (conteneur), Noyau démarre en arrière-plan, journal dans `~/.noyau/data/noyau.log`.
- Windows : installe WSL2 et Ubuntu si besoin (redémarrage possible, puis relancer la commande), active systemd dans WSL, lance `install.sh` dans Ubuntu, ajoute le raccourci « Noyau » au menu Démarrer. Une distribution restée en WSL 1 est signalée (`wsl --set-version Ubuntu 2`). Désinstaller : `$env:NOYAU_UNINSTALL = "1"` puis la même commande `irm … | iex` (retire Noyau dans WSL, la tâche planifiée et le raccourci ; WSL et Ubuntu restent).
- Un service existant que Noyau n'a pas créé n'est jamais remplacé sans `--force`.

Options de `install.sh` : `--dry-run`, `--prefix <dir>`, `--repo <url>`, `--ref <branche>`, `--source <dossier local>`, `--no-service`, `--no-open`, `--engines <liste>`, `--no-engines`, `--easy-address`, `--no-easy-address`, plus les options réseau ci-dessous. Variables : `NOYAU_REPO`, `NOYAU_REF`, `NOYAU_HOME`.

## Ports et adresse d'écoute

| Réglage | Défaut | Installeur | Variable | `noyau config` |
|---|---|---|---|---|
| Port (HTTP et HTTPS sur le même port) | 4242 | `--port` | `NOYAU_PORT` ou `PORT` | `port` |
| Port HTTPS dédié (téléphone, VPN) | 4243 | `--https-port` | `NOYAU_HTTPS_PORT` | `https-port` |
| Adresse d'écoute | 127.0.0.1 (cette machine) ; 0.0.0.0 conservé par une installation existante | `--host` | `NOYAU_HOST` ou `HOST` | `host` |
| Derrière un reverse proxy | non | `--behind-proxy` | `NOYAU_BEHIND_PROXY` | `behind-proxy` |
| URL publique | vide | `--public-url` | `NOYAU_PUBLIC_URL` | `public-url` |
| Proxys de confiance | loopback | | `NOYAU_TRUST_PROXY` | `trust-proxy` |
| Machine de test : les agents Claude y lancent leurs suites de tests au lieu de cette machine | vide (tests permis ici) | | `NOYAU_TEST_MACHINE` | `test-machine` |
| Mémoire commune des agents (Linux avec systemd) : au-delà, le noyau les ralentit avant le navigateur et Noyau, sans les arrêter. Agents lancés ensuite seulement. Ex. `50%` ou `8G` | vide (sans limite) | | `NOYAU_AGENT_MEMORY_LIMIT` | `agent-memory-limit` |

- `--advanced` pose ces questions pendant l'installation.
- Depuis 0.288, une nouvelle installation n'écoute que `127.0.0.1`. Pour le téléphone sur le Wi-Fi, un VPN ou un autre ordinateur : Administration > Accès extérieur > « Ouvrir au réseau local » (ou le choix d'un mode Réseau local, VPN ou HTTPS intégré), le bouton de Réglages > Connecter un téléphone pour un administrateur, ou `noyau config set host 0.0.0.0`. Redémarrage nécessaire.
- Installation existante : au premier démarrage, `noyau config` ou `noyau service install` de la nouvelle version, une instance qui a déjà servi (`instance-id`, `profiles.json`, `login-sessions.json` ou `tls/` dans les données) et dont l'adresse n'était ni réglée ni fixée par variable garde `0.0.0.0`, écrit dans `server.json` (trace : `listen-host-migration.json`). Téléphones jumelés, accès LAN et VPN continuent de fonctionner. Derrière un proxy, rien ne change (`127.0.0.1`). Passer ensuite en tunnel ou reverse proxy rend l'écoute à `127.0.0.1` ; une adresse choisie par l'admin n'est jamais modifiée.
- Docker : l'image lance `--host 0.0.0.0` dans le conteneur (obligatoire pour la publication de ports) ; l'exposition sur l'hôte se règle avec `NOYAU_BIND` dans `docker-compose.yml` (ex. `NOYAU_BIND=127.0.0.1`).
- Si le port choisi est déjà pris par un autre programme, l'installeur propose le suivant libre (sans terminal : il le prend et le signale).
- Les réglages vivent dans `~/.noyau/data/server.json`. Une variable d'environnement l'emporte sur le fichier.
- Les changer ensuite :
  - dans Noyau, Réglages > Serveur (administrateur) ; appliqué au prochain redémarrage ;
  - avec `noyau config set port 8080`, qui vérifie que le port est libre, propose un autre port sinon, puis relance le service ;
  - avec `noyau config` (liste et provenance de chaque valeur), `noyau config get <réglage>` et `noyau config unset <réglage>`.

```bash
curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh -s -- --port 8080 --https-port 8443 --host 127.0.0.1
curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh -s -- --advanced
```

## Derrière un reverse proxy

Les quatre façons d'ouvrir Noyau à l'extérieur (local, VPN, tunnel Cloudflare, reverse proxy ou HTTPS intégré), la vérification réelle et l'appairage du téléphone : [remote-access.md](remote-access.md).

Le proxy (Caddy, Nginx, Traefik) fournit le HTTPS et le nom de domaine. Noyau :
- sert du HTTP seul, sans certificat local ni port HTTPS dédié ni redirection ;
- écoute par défaut sur `127.0.0.1` ;
- lit `X-Forwarded-Proto`, `X-Forwarded-For` et `X-Forwarded-Host`, seulement des proxys de confiance (`trust-proxy`, défaut `loopback`) ;
- utilise l'URL publique pour le QR code de `noyau qr`.

```bash
noyau config set behind-proxy true
noyau config set public-url https://noyau.example.com
```

Caddy (certificat Let's Encrypt automatique, WebSocket inclus) :

```caddy
noyau.example.com {
    reverse_proxy 127.0.0.1:4242
}
```

Nginx (WebSocket nécessaire pour les terminaux des agents) :

```nginx
server {
    listen 443 ssl http2;
    server_name noyau.example.com;
    ssl_certificate     /etc/letsencrypt/live/noyau.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/noyau.example.com/privkey.pem;
    client_max_body_size 200m;

    location / {
        proxy_pass http://127.0.0.1:4242;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1d;
    }
}
```

Avec Docker, le proxy arrive par le réseau Docker et non par `127.0.0.1`. `docker-compose.yml` met donc `NOYAU_TRUST_PROXY=loopback, uniquelocal` :

```bash
NOYAU_BIND=127.0.0.1 NOYAU_BEHIND_PROXY=true NOYAU_PUBLIC_URL=https://noyau.example.com docker compose up -d
```

Ne passe pas Noyau en mode proxy s'il est joignable directement : un client pourrait alors fournir lui-même ses en-têtes X-Forwarded-*. Garde `host` sur `127.0.0.1`, ou limite `trust-proxy` à l'adresse du proxy.

## Docker

```bash
docker run -d --name noyau -p 4242:4242 -p 4243:4243 -v noyau-data:/data -v noyau-home:/home/noyau --restart unless-stopped ghcr.io/getnoyau/noyau:latest
docker exec noyau cat /data/setup-code   # code de premier lancement
docker exec -it noyau bash -c "curl -fsSL https://claude.ai/install.sh | bash && claude"   # moteur + connexion
```

L'image est publiée pour amd64 et arm64 à chaque release (`ghcr.io/getnoyau/noyau`, tags `latest` et `vX.Y.Z`) ; `docker build -t noyau .` la construit depuis un clone. Ports côté hôte : `NOYAU_PORT=8080 NOYAU_HTTPS_PORT=8443 docker compose up -d` (ou un fichier `.env`). `docker-compose.yml` fait la même chose et monte `./workspace` sur `/workspace` pour les projets. Les moteurs et leurs comptes vivent dans le volume `/home/noyau`.

## Commande `noyau`

| Commande | Effet |
|---|---|
| `noyau start [--port n] [--host h] [--data dir]` | Serveur au premier plan |
| `noyau service install\|uninstall\|status\|restart` | Service de démarrage automatique |
| `noyau config [list\|get\|set\|unset]` | Ports, adresse d'écoute, mode proxy (`server.json`) |
| `noyau status` | Système, service et réponse du serveur |
| `noyau open [--setup] [--print]` | Ouvre Noyau (ou le premier lancement) dans le navigateur |
| `noyau qr` | QR code pour ouvrir Noyau sur le téléphone |
| `noyau doctor [--json]` | Diagnostic : chaque problème avec la commande qui le corrige |
| `noyau update [--beta] [--main]` | Dernière release vérifiée (signature ou commit), construite à côté, bascule, redémarrage, retour arrière en cas d'échec ; `--main` suit la branche principale. Détail : [mise-a-jour.md](mise-a-jour.md) |
| `noyau uninstall [--purge] [--yes]` | Retire service, commande et application ; données gardées sauf `--purge` |

## Preuve d'installation

`test/install-e2e/run.sh [image…]` installe le commit courant avec la commande unique dans des conteneurs vierges (par défaut `ubuntu:24.04`, `debian:12`, `fedora:41`), chronomètre, puis vérifie premier lancement, HTTPS, QR et désinstallation. `NOYAU_E2E_DOCKER=1` ajoute l'image Docker. Le workflow `.github/workflows/install.yml` fait de même en CI, plus macOS (installation réelle) et Windows (analyse de `install.ps1`). `test/install-e2e/public.sh` éprouve l'export public (`publish-public.mjs`) servi par un dépôt git local : cinq distributions vierges, `docker compose` et `npx`. Ce qui reste à vérifier à la main (macOS, Windows) : [install-manual-checks.md](install-manual-checks.md).

`scripts/install-matrix/run.sh [scénario…]` (`--list` pour les noms) rejoue le parcours complet d'un utilisateur, commandes publiques à l'identique : un faux GitHub local (TLS signé par une autorité du banc, sous les noms `github.com`, `raw.githubusercontent.com`, `api.github.com`) sert l'export public de HEAD en deux versions, la release installée et la suivante. Pour chaque machine vierge : installation, commande `noyau` dans un nouveau terminal, réponse du serveur, service et linger (systemd), premier compte avec le code d'installation, `noyau doctor`, `noyau update` vers la release suivante, puis `noyau uninstall` (données gardées, serveur arrêté, service retiré).

| Scénario | Machine |
|---|---|
| `ubuntu24-desktop`, `ubuntu22-desktop`, `debian12-desktop`, `fedora-desktop` | systemd et session utilisateur réels, compte avec sudo, ni Node ni git |
| `arch-root`, `opensuse-root` | root, sans systemd |
| `debian12-slow` | 250 ms ± 80, 1 % de pertes, 4 Mbit/s |
| `ubuntu24-nosudo` | compte sans sudo ni prérequis : refus clair, rien d'installé |
| `ubuntu24-nosudo-ready` | compte sans sudo, prérequis posés par l'administrateur |
| `docker`, `compose`, `npx` | image construite et volumes ; commande de la page Télécharger puis mise à jour affichée par Noyau ; `npx github:getnoyau/noyau start` puis sa mise à jour |

Une machine à la fois (≈ 5 à 15 min chacune) ; `NOYAU_MATRIX_LOGS=dossier` garde journaux et `results.txt`. En CI : job « Banc » (déclenchement manuel avec `bench`, et chaque lundi).

## Chiffrement du disque

Les clés de Noyau sont dans son dossier de données. Chiffrez le disque de la machine et vos sauvegardes : voir [chiffrement-disque.md](chiffrement-disque.md).

## Installation manuelle

```bash
git clone https://github.com/getnoyau/noyau.git && cd noyau
npm ci --include=dev && npm run build
node apps/server/bin/noyau.mjs start
```

## Par système

| Fonction | Linux | macOS | Windows (WSL2) |
|---|---|---|---|
| Processus, mémoire, CPU | `/proc` | `ps`, `top`, `vm_stat`, `sysctl` | comme Linux |
| Priorité des agents | nice par thread + `oom_score_adj` | nice | comme Linux |
| Swap par processus, swappiness | oui | non | comme Linux |
| Service | systemd --user | LaunchAgent | systemd dans WSL |

Une fonction sans équivalent se désactive sans erreur. `NOYAU_PLATFORM=darwin|win32` simule un autre système pour les tests.
