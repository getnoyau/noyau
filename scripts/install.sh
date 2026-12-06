#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installe Noyau sur Linux, macOS ou WSL2 : dépendances (Node 22.13+, git, tmux, openssl), application dans ~/.noyau,
# moteurs d'agents (proposés), service (systemd --user ou LaunchAgent), commande `noyau`, puis ouvre le premier lancement.
#   curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh
#   bash scripts/install.sh --dry-run        # affiche ce qui serait fait, sans rien modifier
# Installe la dernière release dont l'étiquette est signée par la clé de release ci-dessous (vérifiée avant toute exécution).
# Script vérifiable avant de le lancer : install.sh.sig et install.sh.sha256 à côté, voir release-keys/README.md.
# Lancé par sh (dash) : relance avec bash, en retéléchargeant le script si on le lit depuis un tube.
if [ -z "${BASH_VERSION:-}" ]; then
  command -v bash >/dev/null 2>&1 || { echo "Erreur : bash est requis (apt install bash, apk add bash)." >&2; exit 1; }
  if [ -f "$0" ] && [ "$(basename "$0")" = install.sh ]; then exec bash "$0" "$@"; fi
  curl -fsSL "${NOYAU_INSTALL_URL:-https://raw.githubusercontent.com/getnoyau/noyau/${NOYAU_REF:-main}/scripts/install.sh}" | bash -s -- "$@"
  status=$?
  # Read the rest of the piped script: otherwise the user's curl ends with "curl: (23) Failure writing output".
  [ -t 0 ] || cat >/dev/null 2>&1 || true
  exit $status
fi
set -euo pipefail
STARTED_AT=$(date +%s)

# Dépôt public prévu au lot J ; NOYAU_REPO ou --repo pour un autre dépôt, --source pour une copie locale.
REPO="${NOYAU_REPO:-https://github.com/getnoyau/noyau.git}"
# Vide : dernière release vX.Y.Z publiée, étiquette signée exigée. Une branche ou une étiquette choisie (--ref) n'est pas vérifiée.
REF="${NOYAU_REF:-}"
RELEASE_SIGNER='noyau-release namespaces="git,file,noyau-runner" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKSqXBlRvS1SpIJHlBggbRdTlGZ3vTLBBYMe2/O9SCtH'
NVM_INSTALLER_SHA256=2d8359a64a3cb07c02389ad88ceecd43f2fa469c06104f92f98df5b6f315275f
INSTALL_PREFIX="${NOYAU_HOME:-$HOME/.noyau}"
# Vides = garder les réglages existants (<data>/server.json), sinon 4242 / 4243 / 127.0.0.1 (une installation existante garde 0.0.0.0).
PORT="${NOYAU_PORT:-}"
HTTPS_PORT="${NOYAU_HTTPS_PORT:-}"
HOST_ADDR="${NOYAU_HOST:-}"
BEHIND_PROXY="${NOYAU_BEHIND_PROXY:-}"
PUBLIC_URL="${NOYAU_PUBLIC_URL:-}"
ADVANCED=0
SOURCE=""
DRY_RUN=0
WITH_SERVICE=1
WITH_OPEN=1
AGENT_USER=0
ENGINES="${NOYAU_ENGINES:-ask}"
NODE_MIN_VERSION=22.13.0
# Code de sortie dédié : WSL doit redémarrer pour activer systemd (install.ps1 relance alors le script).
EXIT_WSL_RESTART=10

usage() {
  cat <<EOF
Usage : install.sh [options]
  --dry-run          Affiche les étapes sans rien installer
  --prefix <dir>     Dossier d'installation (défaut : ~/.noyau)
  --port <n>         Port du serveur, HTTP et HTTPS (défaut : 4242)
  --https-port <n>   Port HTTPS dédié pour VPN et téléphone (défaut : 4243)
  --host <adresse>   Adresse d'écoute : 127.0.0.1 cette machine seule (défaut), 0.0.0.0 réseau local
  --behind-proxy     Derrière un reverse proxy (Caddy, Nginx) : HTTP seul, en-têtes X-Forwarded-*
  --public-url <url> URL publique (ex. https://noyau.example.com), avec --behind-proxy
  --advanced         Pose les questions réseau (ports, adresse, proxy)
  --repo <url>       Dépôt git à cloner
  --ref <branche>    Branche ou tag, sans vérification de signature (défaut : dernière release signée)
  --source <dir>     Copie locale du dépôt à installer au lieu de cloner
  --no-service       Ne pas installer le service
  --no-open          Ne pas ouvrir le navigateur
  --engines <liste>  Moteurs à installer : claude,codex (défaut : demande si terminal interactif)
  --no-engines       Ne proposer aucun moteur
  --agent-user       Linux : agents sous un utilisateur Unix séparé, sans accès aux données de Noyau (sudo)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --prefix) INSTALL_PREFIX="$2"; shift ;;
    --port) PORT="$2"; shift ;;
    --https-port) HTTPS_PORT="$2"; shift ;;
    --host) HOST_ADDR="$2"; shift ;;
    --behind-proxy) BEHIND_PROXY=true ;;
    --public-url) PUBLIC_URL="$2"; shift ;;
    --advanced) ADVANCED=1 ;;
    --repo) REPO="$2"; shift ;;
    --ref) REF="$2"; shift ;;
    --source) SOURCE="$2"; shift ;;
    --no-service) WITH_SERVICE=0 ;;
    --no-open) WITH_OPEN=0 ;;
    --engines) ENGINES="$2"; shift ;;
    --no-engines) ENGINES=none ;;
    --agent-user) AGENT_USER=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Option inconnue : $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

APP="$INSTALL_PREFIX/app"
DATA="$INSTALL_PREFIX/data"
BIN_DIR="$HOME/.local/bin"

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf 'Attention : %s\n' "$*" >&2; }
die() { printf 'Erreur : %s\n' "$*" >&2; exit 1; }
run() {
  if [ "$DRY_RUN" = 1 ]; then printf '+ %s\n' "$*"; else "$@"; fi
}
has() { command -v "$1" >/dev/null 2>&1; }

OS="$(uname -s)"
case "$OS" in
  Linux|Darwin) ;;
  *) die "système non pris en charge ($OS). Sous Windows, lance scripts/install.ps1 (WSL2)." ;;
esac
WSL=0
if [ "$OS" = Linux ] && { [ -n "${WSL_DISTRO_NAME:-}" ] || grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; }; then WSL=1; fi

USER="${USER:-$(id -un)}"
SUDO=""
if [ "$(id -u)" != 0 ]; then
  SUDO="sudo"
  has sudo || SUDO=""
fi

PM=""
if [ "$OS" = Darwin ]; then PM=brew
elif has apt-get; then PM=apt
elif has dnf; then PM=dnf
elif has pacman; then PM=pacman
elif has zypper; then PM=zypper
fi

say "Système : $OS$([ "$WSL" = 1 ] && echo ' (WSL2)'), gestionnaire de paquets : ${PM:-aucun}$([ "$DRY_RUN" = 1 ] && echo ', simulation')"

install_packages() {
  [ $# -eq 0 ] && return 0
  # Sans root ni sudo, le gestionnaire échouerait sur un verrou ou un refus obscur : on dit quoi demander.
  if [ "$PM" != brew ] && [ "$(id -u)" != 0 ] && [ -z "$SUDO" ] && [ "$DRY_RUN" = 0 ]; then
    local cmd
    case "$PM" in
      apt) cmd="apt-get install -y $*" ;; dnf) cmd="dnf install -y $*" ;; pacman) cmd="pacman -S --needed $*" ;;
      zypper) cmd="zypper install $*" ;; *) cmd="(gestionnaire de paquets) $*" ;;
    esac
    die "il manque $* et ce compte n'a pas sudo pour les installer.
  Demande à un administrateur de lancer : $cmd
  (ou de donner sudo à $USER), puis relance la même commande. Rien n'a été installé."
  fi
  case "$PM" in
    brew) require_brew "$@"; run brew install "$@" ;;
    apt) run $SUDO apt-get update -qq; run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" ;;
    dnf) run $SUDO dnf install -y "$@" ;;
    # -Syu : base de paquets vide sur un système neuf ; Arch proscrit -Sy seul (mise à jour partielle).
    pacman) run $SUDO pacman -Syu --needed --noconfirm "$@" ;;
    zypper) run $SUDO zypper --non-interactive install "$@" ;;
    *) die "installe à la main : $* (aucun gestionnaire de paquets reconnu)" ;;
  esac
}

# Paquets selon le gestionnaire : outils de compilation pour node-pty si aucun binaire précompilé ne convient.
packages_for() {
  case "$PM:$1" in
    *:git) echo git ;;
    *:tmux) echo tmux ;;
    *:curl) echo curl ;;
    *:openssl) echo openssl ;;
    # ssh-keygen verifies the release tag signature before anything is run.
    apt:ssh-keygen) echo openssh-client ;;
    dnf:ssh-keygen|zypper:ssh-keygen) echo openssh-clients ;;
    pacman:ssh-keygen) echo openssh ;;
    apt:build) echo build-essential python3 ;;
    dnf:build) echo gcc-c++ make python3 ;;
    pacman:build) echo base-devel python ;;
    zypper:build) echo gcc-c++ make python3 ;;
    brew:build) echo "" ;;
  esac
}

# Homebrew only when something must be installed: git, tmux and Node may come from MacPorts, Nix or official builds.
load_brew() {
  local prefix
  for prefix in /opt/homebrew /usr/local; do [ -x "$prefix/bin/brew" ] && eval "$("$prefix/bin/brew" shellenv)" && return 0; done
  return 1
}
require_brew() {
  has brew && return 0
  # Installed but missing from this shell's PATH (fresh Terminal profile): use it as is.
  load_brew && return 0
  if [ "$DRY_RUN" = 1 ]; then warn "Homebrew absent (https://brew.sh) : il serait proposé pour installer $*."; return 0; fi
  # A plain Mac has no Homebrew: offer its official installer (it asks for the session password) instead of stopping.
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    local answer
    printf 'Homebrew (https://brew.sh) est nécessaire pour installer %s. L’installer maintenant ? Ton mot de passe de session sera demandé. [O/n] ' "$*" > /dev/tty
    read -r answer < /dev/tty || answer=n
    case "$answer" in
      ""|o|O|oui|y|Y|yes)
        /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" < /dev/tty \
          || die "l'installation de Homebrew a échoué. Installe-le depuis https://brew.sh puis relance la même commande."
        load_brew || die "Homebrew installé mais introuvable : ouvre un nouveau Terminal puis relance la même commande."
        return 0 ;;
    esac
  fi
  die "Homebrew est requis pour installer $* : https://brew.sh, puis relance ce script (ou installe-les autrement). Rien n'a été installé."
}
if [ "$OS" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then
  warn "outils en ligne de commande Xcode absents : « xcode-select --install » si la compilation échoue."
fi

missing=()
# Forme ${a[@]+…} : le bash 3.2 de macOS refuse un tableau vide sous set -u.
need() { local packages; read -r -a packages <<< "$(packages_for "$1")"; missing+=(${packages[@]+"${packages[@]}"}); }
has git || need git
has tmux || need tmux
has curl || need curl
has openssl || need openssl
has ssh-keygen || need ssh-keygen
if [ "$OS" = Linux ] && ! has make; then need build; fi
if [ ${#missing[@]} -gt 0 ]; then
  say "Installation de : ${missing[*]}"
  install_packages "${missing[@]}"
else
  say "git, tmux, curl, openssl et ssh-keygen présents"
fi

sha256_of() { if has sha256sum; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
# Installeur tiers épinglé : téléchargé, comparé à son SHA-256 connu, puis seulement exécuté.
run_checked_script() {
  if [ "$DRY_RUN" = 1 ]; then printf '+ curl %s (SHA-256 %s) | bash\n' "$1" "$2"; return 0; fi
  local file; file="$(mktemp)"
  curl -fsSL "$1" -o "$file" || { rm -f "$file"; die "téléchargement impossible : $1"; }
  if [ "$(sha256_of "$file")" != "$2" ]; then rm -f "$file"; die "empreinte inattendue pour $1 : installation arrêtée."; fi
  bash "$file"; local status=$?
  rm -f "$file"
  return $status
}

# pdfjs-dist (aperçu et texte des PDF) exige Node 22.13 ou plus.
node_ok() { node -e 'const [a, b] = process.versions.node.split(".").map(Number), [x, y] = process.argv[1].split(".").map(Number); process.exit(a > x || (a === x && b >= y) ? 0 : 1)' "$NODE_MIN_VERSION" 2>/dev/null; }
load_nvm() { export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" || true; }
if ! has node || ! node_ok; then load_nvm; fi
if has node && node_ok; then
  say "Node $(node -v) présent"
else
  say "Installation de Node $NODE_MIN_VERSION+$(has node && echo " (Node $(node -v) trop ancien)")"
  if [ "$OS" = Darwin ] && { has brew || load_brew; }; then
    if brew list node >/dev/null 2>&1; then run brew upgrade node; else run brew install node; fi
  else
    # nvm : sans droits administrateur et indépendant de l'âge des paquets de la distribution.
    run_checked_script https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh "$NVM_INSTALLER_SHA256"
    if [ "$DRY_RUN" = 0 ]; then load_nvm; fi
    run nvm install 22
  fi
  if [ "$DRY_RUN" = 0 ] && ! node_ok; then die "Node $NODE_MIN_VERSION+ introuvable après installation."; fi
fi
NODE_BIN="$(command -v node || echo node)"

# Dernière étiquette vX.Y.Z du dépôt (vide si aucune release n'est publiée).
latest_release() {
  git ls-remote --tags --refs "$REPO" 'v*' 2>/dev/null | sed -n 's#.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$#\1#p' | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -n 1
}
# Signature SSH de l'étiquette contre la clé de release écrite dans ce script, avant tout npm ci (qui exécute du code).
verify_release_tag() {
  if [ "$DRY_RUN" = 1 ]; then printf '+ git verify-tag %s (clé noyau-release)\n' "$REF"; return 0; fi
  has ssh-keygen || return 2
  local signers status=0; signers="$(mktemp)"
  printf '%s\n' "$RELEASE_SIGNER" > "$signers"
  git -C "$APP" -c gpg.format=ssh -c gpg.ssh.allowedSignersFile="$signers" verify-tag "$REF" >/dev/null 2>&1 || status=1
  rm -f "$signers"
  return $status
}
release_refused() {
  if [ "$1" = 2 ]; then die "ssh-keygen (OpenSSH 8.2 ou plus) est requis pour vérifier la signature de $REF. Installe openssh-client puis relance."; fi
  die "l'étiquette $REF n'est pas signée par la clé de release de Noyau : installation arrêtée, rien n'a été exécuté."
}

SIGNED=0
if [ -z "$SOURCE" ] && [ -z "$REF" ]; then
  if [ "$DRY_RUN" = 1 ]; then REF=vX.Y.Z; SIGNED=1
  else
    REF="$(latest_release || true)"
    if [ -n "$REF" ]; then SIGNED=1
    else REF=main; warn "aucune release publiée sur $REPO : installation de la branche main, sans vérification de signature."; fi
  fi
fi
REF="${REF:-main}"
[ -z "$SOURCE" ] && [ "$SIGNED" = 0 ] && [ "$REF" != main ] && warn "$REF choisie avec --ref : signature non vérifiée."

say "Application dans $APP$([ -z "$SOURCE" ] && echo " ($REF$([ "$SIGNED" = 1 ] && echo ', signature exigée'))")"
run mkdir -p "$INSTALL_PREFIX" "$DATA"
if [ -n "$SOURCE" ]; then
  if [ -d "$APP/.git" ]; then run git -C "$APP" pull --ff-only "$SOURCE" HEAD
  else run git clone --depth 1 "file://$(cd "$SOURCE" && pwd)" "$APP"; fi
elif [ "$SIGNED" = 1 ] && [ -d "$APP/.git" ]; then
  # Étiquette vérifiée avant d'être extraite : l'application en place ne change pas si la signature manque.
  run git -C "$APP" fetch --depth 1 origin "refs/tags/$REF:refs/tags/$REF"
  verify_release_tag || release_refused $?
  run git -C "$APP" checkout -q "refs/tags/$REF"
elif [ "$SIGNED" = 1 ]; then
  run git clone --depth 1 --branch "$REF" "$REPO" "$APP"
  verify_release_tag || { status=$?; rm -rf "$APP"; release_refused $status; }
elif [ -d "$APP/.git" ]; then
  run git -C "$APP" fetch --depth 1 origin "$REF"
  run git -C "$APP" checkout -q FETCH_HEAD
else
  run git clone --depth 1 --branch "$REF" "$REPO" "$APP"
fi

say "Dépendances et interface"
# --include=dev : vite construit l'interface, même si NODE_ENV=production est défini.
# Up to three tries: on a lossy link npm gives up on a reset connection, and a retry restarts from its cache.
npm_ci() { run env NOYAU_SKIP_PREPARE=1 npm --prefix "$APP" ci --include=dev --no-audit --no-fund --fetch-retries=5; }
npm_ci || { say "Réseau instable, nouvel essai"; sleep 5; npm_ci; } || { sleep 15; npm_ci; }
run npm --prefix "$APP" run build

say "Commande noyau dans $BIN_DIR"
run mkdir -p "$BIN_DIR"
# Lanceur plutôt qu'un lien : Node installé par nvm n'est dans le PATH que des shells bash interactifs (pas zsh, fish, cron, scripts).
if [ "$DRY_RUN" = 1 ]; then printf '+ lanceur %s -> %s\n' "$BIN_DIR/noyau" "$APP/apps/server/bin/noyau.mjs"
else
  rm -f "$BIN_DIR/noyau"
  cat > "$BIN_DIR/noyau" <<LAUNCHER
#!/bin/sh
# noyau: lanceur de l'installeur
NODE="$NODE_BIN"; [ -x "\$NODE" ] || NODE=node
exec "\$NODE" "$APP/apps/server/bin/noyau.mjs" "\$@"
LAUNCHER
  chmod 755 "$BIN_DIR/noyau"
fi
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    RC="$HOME/.$(basename "${SHELL:-bash}")rc"
    if [ "$DRY_RUN" = 0 ] && ! grep -qs '# noyau: PATH' "$RC"; then
      printf '\nexport PATH="$HOME/.local/bin:$PATH" # noyau: PATH\n' >> "$RC"
      say "PATH complété dans $RC (nouveau terminal, ou « source $RC »)"
    fi
    export PATH="$BIN_DIR:$PATH"
    PATH_ADDED=1
    ;;
esac

# Moteurs : Noyau pilote les agents installés sur la machine, avec les abonnements de l'utilisateur.
engine_installed() { has "$1" || [ -x "$HOME/.local/bin/$1" ]; }
install_engine() {
  case "$1" in
    claude) run bash -c "curl -fsSL https://claude.ai/install.sh | bash" ;;
    # --prefix ~/.local : sans sudo, même quand Node vient de la distribution.
    codex) run npm install -g --prefix "$HOME/.local" --no-audit --no-fund @openai/codex ;;
    *) warn "moteur inconnu : $1 (claude, codex)" ;;
  esac
}
present=""
for bin in claude codex agy; do engine_installed "$bin" && present="$present $bin"; done
if [ -n "$present" ]; then say "Moteurs déjà présents :$present"; fi
if [ "$ENGINES" = ask ]; then
  ENGINES=none
  if [ -z "$present" ] && [ -r /dev/tty ] && [ "$DRY_RUN" = 0 ] && (exec </dev/tty) 2>/dev/null; then
    printf '\nAucun moteur d'"'"'agent trouvé. Lequel installer ?\n  1) Claude Code (abonnement Claude)\n  2) Codex (abonnement ChatGPT)\n  3) les deux\n  4) aucun pour l'"'"'instant\nChoix [1] : '
    read -r choice </dev/tty || choice=4
    case "${choice:-1}" in 1) ENGINES=claude ;; 2) ENGINES=codex ;; 3) ENGINES=claude,codex ;; *) ENGINES=none ;; esac
  fi
fi
if [ "$ENGINES" != none ]; then
  for engine in ${ENGINES//,/ }; do
    if engine_installed "$engine"; then continue; fi
    say "Installation du moteur $engine"
    install_engine "$engine" || warn "installation de $engine échouée : réessaie depuis Mise en route → Moteurs."
  done
fi

# Réglages réseau : questions en mode avancé, ports déjà pris détectés, écrits dans <data>/server.json.
noyau_cli() { "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" "$@" --data "$DATA"; }
tty_ok() { [ -r /dev/tty ] && (exec </dev/tty) 2>/dev/null; }
ask() { # ask <question> <défaut> -> réponse
  local answer
  printf '%s [%s] : ' "$1" "$2" >/dev/tty
  read -r answer </dev/tty || answer=""
  printf '%s' "${answer:-$2}"
}
port_used() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
# -L: a running Noyau answers plain HTTP with a 308 to HTTPS on the same port.
port_is_noyau() { curl -fsSkL --max-time 3 "http://127.0.0.1:$1/api/auth/profiles" 2>/dev/null | grep -q '"profiles"\|setupNeeded'; }
free_port() { local candidate=$(( $1 + 1 )); while [ "$candidate" -lt $(( $1 + 50 )) ]; do if [ "$candidate" != "$2" ] && ! port_used "$candidate"; then echo "$candidate"; return; fi; candidate=$(( candidate + 1 )); done; }
if [ "$DRY_RUN" = 0 ]; then
  [ -n "$PORT" ] || PORT="$(noyau_cli config get port)"
  [ -n "$HTTPS_PORT" ] || HTTPS_PORT="$(noyau_cli config get https-port)"
  HOST_GIVEN="$HOST_ADDR"
  [ -n "$HOST_ADDR" ] || HOST_ADDR="$(noyau_cli config get host)"
  [ -n "$BEHIND_PROXY" ] || BEHIND_PROXY="$(noyau_cli config get behind-proxy)"
  if [ "$ADVANCED" = 1 ] && tty_ok; then
    printf '\nRéglages réseau (Entrée garde la valeur proposée) :\n' >/dev/tty
    PORT="$(ask "Port de Noyau (HTTP et HTTPS)" "$PORT")"
    case "$(ask "Derrière un reverse proxy (Caddy, Nginx) ? o/n" "$([ "$BEHIND_PROXY" = true ] && echo o || echo n)")" in o*|O*|y*|Y*) BEHIND_PROXY=true ;; *) BEHIND_PROXY=false ;; esac
    if [ "$BEHIND_PROXY" = true ]; then
      [ "$HOST_ADDR" != 0.0.0.0 ] || HOST_ADDR=127.0.0.1
      HOST_ADDR="$(ask "Adresse d'écoute (127.0.0.1 : seul le proxy y accède)" "$HOST_ADDR")"
      PUBLIC_URL="$(ask "URL publique (ex. https://noyau.example.com)" "${PUBLIC_URL:-$(noyau_cli config get public-url | sed 's/(vide)//')}")"
    else
      HTTPS_PORT="$(ask "Port HTTPS dédié (VPN, téléphone)" "$HTTPS_PORT")"
      HOST_ADDR="$(ask "Adresse d'écoute (127.0.0.1 : cette machine seule ; 0.0.0.0 : réseau local, téléphone, VPN)" "$HOST_ADDR")"
    fi
  fi
  # Un port pris par un autre programme ferait échouer le démarrage : on propose le suivant libre.
  for which in PORT HTTPS_PORT; do
    [ "$which" = HTTPS_PORT ] && [ "$BEHIND_PROXY" = true ] && continue
    value="${!which}"
    if port_used "$value" && ! port_is_noyau "$PORT"; then
      other="$([ "$which" = PORT ] && echo "$HTTPS_PORT" || echo "$PORT")"
      proposal="$(free_port "$value" "$other")"
      [ -n "$proposal" ] || die "le port $value est pris et aucun port libre trouvé après lui : relance avec --port <n>."
      if tty_ok; then
        proposal="$(ask "Le port $value est déjà utilisé. Port à utiliser" "$proposal")"
      else
        warn "le port $value est déjà utilisé : Noyau prend le port $proposal."
      fi
      printf -v "$which" '%s' "$proposal"
    fi
  done
  say "Réseau : port $PORT$([ "$BEHIND_PROXY" = true ] && echo " (derrière un proxy${PUBLIC_URL:+, $PUBLIC_URL})" || echo ", HTTPS dédié $HTTPS_PORT"), écoute $HOST_ADDR"
  noyau_cli config set port "$PORT" --no-restart >/dev/null
  noyau_cli config set https-port "$HTTPS_PORT" --no-restart >/dev/null
  # Written only when chosen: left at its default, Accès extérieur can still open Noyau to the network by picking a mode.
  if [ -n "$HOST_GIVEN" ] || [ "$ADVANCED" = 1 ]; then noyau_cli config set host "$HOST_ADDR" --no-restart >/dev/null; fi
  noyau_cli config set behind-proxy "$BEHIND_PROXY" --no-restart >/dev/null
  if [ -n "$PUBLIC_URL" ]; then noyau_cli config set public-url "$PUBLIC_URL" --no-restart >/dev/null; fi
fi
PORT="${PORT:-4242}"

if [ "$WITH_SERVICE" = 1 ]; then
  if [ "$OS" = Linux ] && [ "$DRY_RUN" = 0 ] && ! systemctl --user show-environment >/dev/null 2>&1; then
    if [ "$WSL" = 1 ]; then
      say "Activation de systemd dans WSL (/etc/wsl.conf)"
      printf '[boot]\nsystemd=true\n' | $SUDO tee -a /etc/wsl.conf >/dev/null
      warn "redémarre WSL (« wsl --shutdown » depuis Windows) puis relance ce script."
      exit "$EXIT_WSL_RESTART"
    fi
    warn "systemd --user indisponible (conteneur, session sans systemd) : Noyau démarre en arrière-plan, sans redémarrage automatique."
    WITH_SERVICE=0
    DETACHED=1
  fi
fi
if [ "$WITH_SERVICE" = 1 ]; then
  say "Service ($([ "$OS" = Darwin ] && echo 'LaunchAgent' || echo 'systemd --user'))"
  run "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" service install --data "$DATA"
  # Sans « linger », systemd --user ne démarre Noyau qu'à l'ouverture d'une session.
  if [ "$OS" = Linux ] && [ "$DRY_RUN" = 0 ] && [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
    $SUDO loginctl enable-linger "$USER" || warn "linger non activé : Noyau démarrera à ta prochaine connexion."
  fi
  # Opt-in: agents under a separate Unix user (docs/audits/agent-user-isolation.md), then Noyau restarts to use it.
  if [ "$AGENT_USER" = 1 ] && [ "$OS" = Linux ]; then
    say "Utilisateur séparé pour les agents"
    if [ "$DRY_RUN" = 1 ]; then printf '+ %s\n' "$SUDO $APP/scripts/enable-agent-user.sh --noyau-user $USER"
    elif $SUDO "$APP/scripts/enable-agent-user.sh" --noyau-user "$USER"; then systemctl --user restart noyau || true
    else warn "isolation des agents non activée ; plus tard : sudo $APP/scripts/enable-agent-user.sh"; fi
  fi
fi

URL="http://localhost:$PORT"
case "${HOST_ADDR:-0.0.0.0}" in 0.0.0.0|127.0.0.1|localhost|::) PROBE_HOST=127.0.0.1 ;; *) PROBE_HOST="$HOST_ADDR" ;; esac
if [ "$DRY_RUN" = 0 ] && [ "${DETACHED:-0}" = 1 ]; then
  nohup "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" start --data "$DATA" >> "$DATA/noyau.log" 2>&1 &
fi
UP=0
if [ "$DRY_RUN" = 0 ] && { [ "$WITH_SERVICE" = 1 ] || [ "${DETACHED:-0}" = 1 ]; }; then
  say "Démarrage"
  for _ in $(seq 1 90); do
    if curl -fsSk -o /dev/null "http://$PROBE_HOST:$PORT/api/auth/profiles" 2>/dev/null; then UP=1; break; fi
    sleep 1
  done
  [ "$UP" = 1 ] || warn "Noyau ne répond pas encore : « noyau doctor » indique quoi corriger."
fi

ELAPSED=$(( $(date +%s) - STARTED_AT ))
say "Noyau est installé en $((ELAPSED / 60)) min $((ELAPSED % 60)) s : $URL"
if [ "$UP" = 1 ]; then
  # Premier lancement : affiche le code d'installation et ouvre le navigateur sur la création du compte administrateur.
  if [ "$WITH_OPEN" = 1 ] && { [ "$OS" = Darwin ] || [ "$WSL" = 1 ] || [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; }; then
    "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" open --setup --port "$PORT" --data "$DATA" || true
  else
    "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" open --setup --port "$PORT" --data "$DATA" --print || true
  fi
  echo
  echo "Sur ton téléphone (même Wi-Fi) :"
  "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" qr --port "$PORT" --data "$DATA" || true
  echo
  echo "En cas de souci : noyau doctor · mise à jour : noyau update · désinstallation : noyau uninstall"
fi
if [ "$WITH_SERVICE" = 0 ] && [ "${DETACHED:-0}" = 0 ]; then
  # --no-service : rien ne tourne encore ; chemin complet tant que le PATH du terminal courant n'inclut pas ~/.local/bin.
  CLI="$([ "${PATH_ADDED:-0}" = 1 ] && echo "$BIN_DIR/noyau" || echo noyau)"
  DATA_ARG="$([ "$DATA" = "$HOME/.noyau/data" ] || printf ' --data %q' "$DATA")"
  echo
  echo "Aucun service installé (--no-service). Pour démarrer Noyau :"
  echo "  $CLI start$DATA_ARG"
  echo "puis, dans un autre terminal, premier lancement : $CLI open --setup$DATA_ARG"
  echo "Démarrage automatique plus tard : $CLI service install$DATA_ARG"
fi
