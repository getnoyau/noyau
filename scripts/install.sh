#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installs Noyau on Linux, macOS or WSL2: dependencies (Node 22.13+, git, tmux, openssl), app in ~/.noyau,
# agent engines (offered), service (systemd --user or LaunchAgent), `noyau` command, then opens the first launch.
#   curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh
#   bash scripts/install.sh --dry-run        # shows what would be done, changes nothing
# Installs the latest release whose tag is signed by the release key below (checked before anything runs).
# The script can be checked before running it: install.sh.sig and install.sh.sha256 next to it, see release-keys/README.md.
# Run by sh (dash): runs again with bash, downloading the script again when it is read from a pipe.
if [ -z "${BASH_VERSION:-}" ]; then
  command -v bash >/dev/null 2>&1 || { echo "Error: bash is required (apt install bash, apk add bash)." >&2; exit 1; }
  if [ -f "$0" ] && [ "$(basename "$0")" = install.sh ]; then exec bash "$0" "$@"; fi
  curl -fsSL "${NOYAU_INSTALL_URL:-https://raw.githubusercontent.com/getnoyau/noyau/${NOYAU_REF:-main}/scripts/install.sh}" | bash -s -- "$@"
  status=$?
  # Read the rest of the piped script: otherwise the user's curl ends with "curl: (23) Failure writing output".
  [ -t 0 ] || cat >/dev/null 2>&1 || true
  exit $status
fi
set -euo pipefail
STARTED_AT=$(date +%s)

# Public repo planned for batch J; NOYAU_REPO or --repo for another repo, --source for a local copy.
REPO="${NOYAU_REPO:-https://github.com/getnoyau/noyau.git}"
# Empty: latest published vX.Y.Z release, signed tag required. A chosen branch or tag (--ref) is not verified.
REF="${NOYAU_REF:-}"
RELEASE_SIGNER='noyau-release namespaces="git,file,noyau-runner" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKSqXBlRvS1SpIJHlBggbRdTlGZ3vTLBBYMe2/O9SCtH'
NVM_INSTALLER_SHA256=2d8359a64a3cb07c02389ad88ceecd43f2fa469c06104f92f98df5b6f315275f
INSTALL_PREFIX="${NOYAU_HOME:-$HOME/.noyau}"
PREFIX_GIVEN="${NOYAU_HOME:-}"
# Empty = keep existing settings (<data>/server.json), otherwise 4242 / 4243 / 127.0.0.1 (an existing install keeps 0.0.0.0).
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
EASY_ADDRESS=ask
ENGINES="${NOYAU_ENGINES:-ask}"
NODE_MIN_VERSION=22.13.0
# Dedicated exit code: WSL must restart to enable systemd (install.ps1 then reruns the script).
EXIT_WSL_RESTART=10

usage() {
  cat <<EOF
Usage: install.sh [options]
  --dry-run          Show the steps without installing anything
  --prefix <dir>     Install folder (default: ~/.noyau)
  --port <n>         Server port, HTTP and HTTPS (default: 4242)
  --https-port <n>   Dedicated HTTPS port for VPN and phone (default: 4243)
  --host <address>   Listen address: 127.0.0.1 this machine only (default), 0.0.0.0 local network
  --behind-proxy     Behind a reverse proxy (Caddy, Nginx): plain HTTP, X-Forwarded-* headers
  --public-url <url> Public URL (e.g. https://noyau.example.com), with --behind-proxy
  --advanced         Ask the network questions (ports, address, proxy)
  --repo <url>       Git repository to clone
  --ref <branch>     Branch or tag, without signature check (default: latest signed release)
  --source <dir>     Local copy of the repository to install instead of cloning
  --no-service       Do not install the service
  --no-open          Do not open the browser
  --engines <list>   Engines to install: claude,codex (default: ask in an interactive terminal)
  --no-engines       Offer no engine
  --easy-address     Open Noyau at https://noyau.local on this computer (Linux and macOS; default: ask in an interactive terminal)
  --no-easy-address  Do not offer it
  --agent-user       Linux: agents under a separate Unix user, with no access to Noyau's data (sudo)
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --prefix) INSTALL_PREFIX="$2"; PREFIX_GIVEN="$2"; shift ;;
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
    --easy-address) EASY_ADDRESS=yes ;;
    --no-easy-address) EASY_ADDRESS=no ;;
    --agent-user) AGENT_USER=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

APP="$INSTALL_PREFIX/app"
DATA="$INSTALL_PREFIX/data"
BIN_DIR="$HOME/.local/bin"

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
EXPLAINED=0
die() { EXPLAINED=1; printf 'Error: %s\n' "$*" >&2; exit 1; }
# "set -e" stops at a failed command without a word: name that command. Above 128 a signal stopped us, usually Ctrl-C.
on_exit() {
  if [ "$1" = 0 ] || [ "$1" -gt 128 ] || [ "$EXPLAINED" = 1 ]; then return 0; fi
  printf 'Error: the installation stopped (code %s) at: %s\n' "$1" "$2" >&2
}
trap 'on_exit "$?" "$BASH_COMMAND"' EXIT
run() {
  if [ "$DRY_RUN" = 1 ]; then printf '+ %s\n' "$*"; else "$@"; fi
}
has() { command -v "$1" >/dev/null 2>&1; }

OS="$(uname -s)"
case "$OS" in
  Linux|Darwin) ;;
  *) die "unsupported system ($OS). On Windows, run scripts/install.ps1 (WSL2)." ;;
esac
WSL=0
if [ "$OS" = Linux ] && { [ -n "${WSL_DISTRO_NAME:-}" ] || grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; }; then WSL=1; fi
# Computer control of the Windows screen starts Windows programs from WSL (interop).
wsl_interop_note() {
  [ "$WSL" = 1 ] && [ -n "${WSL_DISTRO_NAME:-}" ] || return 0
  [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || [ -e /proc/sys/fs/binfmt_misc/WSLInterop-late ] ||
    say "Note: WSL interop is off, so computer control of the Windows screen will not work (set enabled=true under [interop] in /etc/wsl.conf)."
}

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

say "System: $OS$([ "$WSL" = 1 ] && echo ' (WSL2)'), package manager: ${PM:-none}$([ "$DRY_RUN" = 1 ] && echo ', dry run')"
wsl_interop_note

install_packages() {
  [ $# -eq 0 ] && return 0
  # Without root or sudo, the package manager would fail on a lock or an obscure refusal: say what to ask for.
  if [ "$PM" != brew ] && [ "$(id -u)" != 0 ] && [ -z "$SUDO" ] && [ "$DRY_RUN" = 0 ]; then
    local cmd
    case "$PM" in
      apt) cmd="apt-get install -y $*" ;; dnf) cmd="dnf install -y $*" ;; pacman) cmd="pacman -S --needed $*" ;;
      zypper) cmd="zypper install $*" ;; *) cmd="(package manager) $*" ;;
    esac
    die "$* missing and this account has no sudo to install them.
  Ask an administrator to run: $cmd
  (or to give sudo to $USER), then run the same command again. Nothing was installed."
  fi
  case "$PM" in
    brew) require_brew "$@"; run brew install "$@" ;;
    apt) run $SUDO apt-get update -qq; run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" ;;
    dnf) run $SUDO dnf install -y "$@" ;;
    # -Syu: empty package database on a fresh system; Arch forbids -Sy alone (partial upgrade).
    pacman) run $SUDO pacman -Syu --needed --noconfirm "$@" ;;
    zypper) run $SUDO zypper --non-interactive install "$@" ;;
    *) die "install by hand: $* (no known package manager)" ;;
  esac
}

# Packages per manager: build tools for node-pty if no prebuilt binary fits.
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
  # NOYAU_BREW_PREFIXES: tests point it away from a real Homebrew on the runner.
  for prefix in ${NOYAU_BREW_PREFIXES:-/opt/homebrew /usr/local}; do [ -x "$prefix/bin/brew" ] && eval "$("$prefix/bin/brew" shellenv)" && return 0; done
  return 1
}
require_brew() {
  has brew && return 0
  # Installed but missing from this shell's PATH (fresh Terminal profile): use it as is.
  load_brew && return 0
  if [ "$DRY_RUN" = 1 ]; then warn "Homebrew missing (https://brew.sh): it would be offered to install $*."; return 0; fi
  # A plain Mac has no Homebrew: offer its official installer (it asks for the session password) instead of stopping.
  # /dev/tty may exist without a terminal behind it (ssh without -t, CI): opening it is the real test.
  if (exec </dev/tty >/dev/tty) 2>/dev/null; then
    local answer
    printf 'Homebrew (https://brew.sh) is needed to install %s. Install it now? Your login password will be asked. [Y/n] ' "$*" > /dev/tty
    read -r answer < /dev/tty || answer=n
    case "$answer" in
      ""|o|O|oui|y|Y|yes)
        /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" < /dev/tty \
          || die "Homebrew installation failed. Install it from https://brew.sh, then run the same command again."
        load_brew || die "Homebrew is installed but not found: open a new Terminal, then run the same command again."
        return 0 ;;
    esac
  fi
  die "Homebrew is required to install $*: https://brew.sh, then run this script again (or install them another way). Nothing was installed."
}
if [ "$OS" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then
  warn "Xcode command line tools missing: run \"xcode-select --install\" if a build fails."
fi

missing=()
# ${a[@]+…} form: macOS's bash 3.2 rejects an empty array under set -u.
need() { local packages; read -r -a packages <<< "$(packages_for "$1")"; missing+=(${packages[@]+"${packages[@]}"}); }
has git || need git
has tmux || need tmux
has curl || need curl
has openssl || need openssl
has ssh-keygen || need ssh-keygen
if [ "$OS" = Linux ] && ! has make; then need build; fi
if [ ${#missing[@]} -gt 0 ]; then
  say "Installing: ${missing[*]}"
  install_packages "${missing[@]}"
else
  say "git, tmux, curl, openssl and ssh-keygen found"
fi

sha256_of() { if has sha256sum; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
# Pinned third-party installer: downloaded, compared to its known SHA-256, only then executed.
run_checked_script() {
  if [ "$DRY_RUN" = 1 ]; then printf '+ curl %s (SHA-256 %s) | bash\n' "$1" "$2"; return 0; fi
  local file; file="$(mktemp)"
  curl -fsSL "$1" -o "$file" || { rm -f "$file"; die "download failed: $1"; }
  if [ "$(sha256_of "$file")" != "$2" ]; then rm -f "$file"; die "unexpected checksum for $1: installation stopped."; fi
  bash "$file"; local status=$?
  rm -f "$file"
  return $status
}

# pdfjs-dist (PDF preview and text) requires Node 22.13 or later.
node_ok() { node -e 'const [a, b] = process.versions.node.split(".").map(Number), [x, y] = process.argv[1].split(".").map(Number); process.exit(a > x || (a === x && b >= y) ? 0 : 1)' "$NODE_MIN_VERSION" 2>/dev/null; }
load_nvm() { export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" || true; }
if ! has node || ! node_ok; then load_nvm; fi
if has node && node_ok; then
  say "Node $(node -v) found"
else
  say "Installing Node $NODE_MIN_VERSION+$(has node && echo " (Node $(node -v) is too old)")"
  if [ "$OS" = Darwin ] && { has brew || load_brew; }; then
    if brew list node >/dev/null 2>&1; then run brew upgrade node; else run brew install node; fi
  else
    # nvm: no admin rights needed and independent of the age of the distribution's packages.
    run_checked_script https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh "$NVM_INSTALLER_SHA256"
    if [ "$DRY_RUN" = 0 ]; then load_nvm; fi
    run nvm install 22
  fi
  if [ "$DRY_RUN" = 0 ] && ! node_ok; then die "Node $NODE_MIN_VERSION+ not found after installation."; fi
fi
NODE_BIN="$(command -v node || echo node)"

# Latest vX.Y.Z tag of the repo (empty if no release is published).
latest_release() {
  git ls-remote --tags --refs "$REPO" 'v*' 2>/dev/null | sed -n 's#.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$#\1#p' | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -n 1
}
# SSH signature of the tag against the release key written in this script, before any npm ci (which runs code).
verify_release_tag() {
  if [ "$DRY_RUN" = 1 ]; then printf '+ git verify-tag %s (noyau-release key)\n' "$REF"; return 0; fi
  has ssh-keygen || return 2
  local signers status=0; signers="$(mktemp)"
  printf '%s\n' "$RELEASE_SIGNER" > "$signers"
  git -C "$APP" -c gpg.format=ssh -c gpg.ssh.allowedSignersFile="$signers" verify-tag "$REF" >/dev/null 2>&1 || status=1
  rm -f "$signers"
  return $status
}
release_refused() {
  if [ "$1" = 2 ]; then die "ssh-keygen (OpenSSH 8.2 or later) is required to check the signature of $REF. Install openssh-client, then run again."; fi
  die "tag $REF is not signed by the Noyau release key: installation stopped, nothing was run."
}

SIGNED=0
if [ -z "$SOURCE" ] && [ -z "$REF" ]; then
  if [ "$DRY_RUN" = 1 ]; then REF=vX.Y.Z; SIGNED=1
  else
    REF="$(latest_release || true)"
    if [ -n "$REF" ]; then SIGNED=1
    else REF=main; warn "no release published on $REPO: installing the main branch, without signature check."; fi
  fi
fi
REF="${REF:-main}"
[ -z "$SOURCE" ] && [ "$SIGNED" = 0 ] && [ "$REF" != main ] && warn "$REF chosen with --ref: signature not checked."

say "App in $APP$([ -z "$SOURCE" ] && echo " ($REF$([ "$SIGNED" = 1 ] && echo ', signature required'))")"
run mkdir -p "$INSTALL_PREFIX" "$DATA"
if [ -n "$SOURCE" ]; then
  if [ -d "$APP/.git" ]; then run git -C "$APP" pull --ff-only "$SOURCE" HEAD
  else run git clone --depth 1 "file://$(cd "$SOURCE" && pwd)" "$APP"; fi
elif [ "$SIGNED" = 1 ] && [ -d "$APP/.git" ]; then
  # Tag verified before checkout: the installed app does not change if the signature is missing.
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

say "Dependencies and interface"
# --include=dev: vite builds the UI, even if NODE_ENV=production is set.
# Up to three tries: on a lossy link npm gives up on a reset connection, and a retry restarts from its cache.
npm_ci() { run env NOYAU_SKIP_PREPARE=1 npm --prefix "$APP" ci --include=dev --no-audit --no-fund --fetch-retries=5; }
npm_ci || { say "Unstable network, trying again"; sleep 5; npm_ci; } || { sleep 15; npm_ci; }
run npm --prefix "$APP" run build

say "noyau command in $BIN_DIR"
run mkdir -p "$BIN_DIR"
# Launcher rather than a link: nvm-installed Node is only on the PATH of interactive bash shells (not zsh, fish, cron, scripts).
if [ "$DRY_RUN" = 1 ]; then printf '+ launcher %s -> %s\n' "$BIN_DIR/noyau" "$APP/apps/server/bin/noyau.mjs"
else
  rm -f "$BIN_DIR/noyau"
  cat > "$BIN_DIR/noyau" <<LAUNCHER
#!/bin/sh
# noyau: installer launcher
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
      say "PATH added to $RC (open a new terminal, or run: source $RC)"
    fi
    export PATH="$BIN_DIR:$PATH"
    PATH_ADDED=1
    ;;
esac

# Engines: Noyau drives the agents installed on the machine, with the user's subscriptions.
engine_installed() { has "$1" || [ -x "$HOME/.local/bin/$1" ]; }
install_engine() {
  case "$1" in
    claude) run bash -c "curl -fsSL https://claude.ai/install.sh | bash" ;;
    # --prefix ~/.local: no sudo, even when Node comes from the distribution.
    codex) run npm install -g --prefix "$HOME/.local" --no-audit --no-fund @openai/codex ;;
    *) warn "unknown engine: $1 (claude, codex)" ;;
  esac
}
present=""
for bin in claude codex agy; do engine_installed "$bin" && present="$present $bin"; done
if [ -n "$present" ]; then say "Engines already installed:$present"; fi
if [ "$ENGINES" = ask ]; then
  ENGINES=none
  if [ -z "$present" ] && [ -r /dev/tty ] && [ "$DRY_RUN" = 0 ] && (exec </dev/tty) 2>/dev/null; then
    printf '\nNo agent engine found. Which one should be installed?\n  1) Claude Code (Claude subscription)\n  2) Codex (ChatGPT subscription)\n  3) both\n  4) none for now\nChoice [1]: '
    read -r choice </dev/tty || choice=4
    case "${choice:-1}" in 1) ENGINES=claude ;; 2) ENGINES=codex ;; 3) ENGINES=claude,codex ;; *) ENGINES=none ;; esac
  fi
fi
if [ "$ENGINES" != none ]; then
  for engine in ${ENGINES//,/ }; do
    if engine_installed "$engine"; then continue; fi
    say "Installing the $engine engine"
    install_engine "$engine" || warn "$engine installation failed: try again from Getting started → Engines."
  done
fi

# Network settings: questions in advanced mode, ports already in use detected, written to <data>/server.json.
noyau_cli() { "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" "$@" --data "$DATA"; }
tty_ok() { [ -r /dev/tty ] && (exec </dev/tty) 2>/dev/null; }
ask() { # ask <question> <default> -> answer
  local answer
  printf '%s [%s]: ' "$1" "$2" >/dev/tty
  read -r answer </dev/tty || answer=""
  printf '%s' "${answer:-$2}"
}
port_answers() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
port_held() { "$NODE_BIN" -e 'const s = require("net").createServer(); s.once("error", (e) => process.exit(e.code === "EADDRINUSE" ? 0 : 1)); s.listen(Number(process.argv[1]), process.argv[2], () => process.exit(1))' "$1" "$HOST_ADDR" 2>/dev/null; }
# A new port must also be one Noyau can listen on, as "config set" requires: a port can be held without answering on 127.0.0.1.
port_used() {
  if port_answers "$1"; then return 0; fi
  case "$1" in "$CURRENT_PORT"|"$CURRENT_HTTPS_PORT") return 1 ;; esac
  port_held "$1"
}
# -L: a running Noyau answers plain HTTP with a 308 to HTTPS on the same port.
port_is_noyau() { local page; page="$(curl -fsSkL --max-time 3 "http://127.0.0.1:$1/api/auth/profiles" 2>/dev/null)" || return 1; case "$page" in *'"profiles"'*|*setupNeeded*) return 0 ;; esac; return 1; }
free_port() { local candidate=$(( $1 + 1 )); while [ "$candidate" -lt $(( $1 + 50 )) ] && [ "$candidate" -le 65535 ]; do if [ "$candidate" != "$2" ] && ! port_used "$candidate"; then echo "$candidate"; return; fi; candidate=$(( candidate + 1 )); done; }
# Settings chosen now: a variable for them in the service file would win over server.json, so "service install" removes it.
CHOSEN=""
choose() { # choose <setting> <value>: writes it, and notes it when it is not what Noyau already runs with
  [ "$(noyau_cli config get "$1")" = "$2" ] || CHOSEN="$CHOSEN${CHOSEN:+,}$1"
  local answer
  answer="$(noyau_cli config set "$1" "$2" --no-restart)" || die "$1 $2 was not saved${answer:+: $answer} Fix this, then run the installer again."
}
if [ "$DRY_RUN" = 0 ]; then
  # A reinstall stays on the data folder of the service, unless another place is asked for.
  SERVICE_DATA="$("$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" service data-dir)"
  if [ -n "$SERVICE_DATA" ] && [ "$SERVICE_DATA" != "$DATA" ]; then
    # Elsewhere, the ports are those of the new folder: this script waits for the server there.
    if [ -n "$PREFIX_GIVEN" ]; then CHOSEN=port,https-port; else DATA="$SERVICE_DATA"; say "Data folder of the installed service: $DATA"; fi
  fi
  [ -n "$PORT" ] || PORT="$(noyau_cli config get port)"
  [ -n "$HTTPS_PORT" ] || HTTPS_PORT="$(noyau_cli config get https-port)"
  HOST_GIVEN="$HOST_ADDR"
  [ -n "$HOST_ADDR" ] || HOST_ADDR="$(noyau_cli config get host)"
  [ -n "$BEHIND_PROXY" ] || BEHIND_PROXY="$(noyau_cli config get behind-proxy)"
  if [ "$ADVANCED" = 1 ] && tty_ok; then
    printf '\nNetwork settings (Enter keeps the suggested value):\n' >/dev/tty
    PORT="$(ask "Noyau port (HTTP and HTTPS)" "$PORT")"
    case "$(ask "Behind a reverse proxy (Caddy, Nginx)? y/n" "$([ "$BEHIND_PROXY" = true ] && echo y || echo n)")" in o*|O*|y*|Y*) BEHIND_PROXY=true ;; *) BEHIND_PROXY=false ;; esac
    if [ "$BEHIND_PROXY" = true ]; then
      [ "$HOST_ADDR" != 0.0.0.0 ] || HOST_ADDR=127.0.0.1
      HOST_ADDR="$(ask "Listen address (127.0.0.1: only the proxy reaches it)" "$HOST_ADDR")"
      PUBLIC_URL="$(ask "Public URL (e.g. https://noyau.example.com)" "${PUBLIC_URL:-$(noyau_cli config get public-url | sed 's/(vide)//;s/(empty)//')}")"
    else
      HTTPS_PORT="$(ask "Dedicated HTTPS port (VPN, phone)" "$HTTPS_PORT")"
      HOST_ADDR="$(ask "Listen address (127.0.0.1: this machine only; 0.0.0.0: local network, phone, VPN)" "$HOST_ADDR")"
    fi
  fi
  # The ports Noyau has now, not those just chosen: config get would answer with the variables given to this script.
  current_port() { (unset PORT NOYAU_PORT NOYAU_HTTPS_PORT; noyau_cli config get "$1"); }
  CURRENT_PORT="$(current_port port)"
  CURRENT_HTTPS_PORT="$(current_port https-port)"
  is_own_port() { case "$1" in "$CURRENT_PORT"|"$CURRENT_HTTPS_PORT") port_is_noyau "$CURRENT_PORT" ;; *) port_is_noyau "$1" ;; esac; }
  # A port taken by another program would make startup fail: offer the next free one.
  for which in PORT HTTPS_PORT; do
    [ "$which" = HTTPS_PORT ] && [ "$BEHIND_PROXY" = true ] && continue
    value="${!which}"
    if port_used "$value" && ! is_own_port "$value"; then
      other="$([ "$which" = PORT ] && echo "$HTTPS_PORT" || echo "$PORT")"
      proposal="$(free_port "$value" "$other")"
      [ -n "$proposal" ] || die "port $value is taken and no free port was found after it: run again with --port <n>."
      if tty_ok; then
        proposal="$(ask "Port $value is already in use. Port to use" "$proposal")"
      else
        warn "port $value is already in use: Noyau takes port $proposal."
      fi
      printf -v "$which" '%s' "$proposal"
    fi
  done
  say "Network: port $PORT$([ "$BEHIND_PROXY" = true ] && echo " (behind a proxy${PUBLIC_URL:+, $PUBLIC_URL})" || echo ", dedicated HTTPS $HTTPS_PORT"), listening on $HOST_ADDR"
  choose port "$PORT"
  choose https-port "$HTTPS_PORT"
  # Written only when chosen: left at its default, Remote access can still open Noyau to the network by picking a mode.
  if [ -n "$HOST_GIVEN" ] || [ "$ADVANCED" = 1 ]; then choose host "$HOST_ADDR"; fi
  choose behind-proxy "$BEHIND_PROXY"
  if [ -n "$PUBLIC_URL" ]; then choose public-url "$PUBLIC_URL"; fi
fi
PORT="${PORT:-4242}"

if [ "$WITH_SERVICE" = 1 ]; then
  if [ "$OS" = Linux ] && [ "$DRY_RUN" = 0 ] && ! systemctl --user show-environment >/dev/null 2>&1; then
    if [ "$WSL" = 1 ]; then
      say "Enabling systemd in WSL (/etc/wsl.conf)"
      printf '[boot]\nsystemd=true\n' | $SUDO tee -a /etc/wsl.conf >/dev/null
      warn "restart WSL (\"wsl --shutdown\" from Windows), then run this script again."
      EXPLAINED=1
      exit "$EXIT_WSL_RESTART"
    fi
    warn "systemd --user unavailable (container, session without systemd): Noyau starts in the background, without automatic restart."
    WITH_SERVICE=0
    DETACHED=1
  fi
fi
if [ "$WITH_SERVICE" = 1 ]; then
  say "Service ($([ "$OS" = Darwin ] && echo 'LaunchAgent' || echo 'systemd --user'))"
  run "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" service install --data "$DATA" ${CHOSEN:+--chosen "$CHOSEN"}
  # Without "linger", systemd --user only starts Noyau when a session opens.
  if [ "$OS" = Linux ] && [ "$DRY_RUN" = 0 ] && [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
    $SUDO loginctl enable-linger "$USER" || warn "linger not enabled: Noyau will start at your next login."
  fi
  # Opt-in: agents under a separate Unix user (docs/audits/agent-user-isolation.md), then Noyau restarts to use it.
  if [ "$AGENT_USER" = 1 ] && [ "$OS" = Linux ]; then
    say "Separate user for agents"
    if [ "$DRY_RUN" = 1 ]; then printf '+ %s\n' "$SUDO $APP/scripts/enable-agent-user.sh --noyau-user $USER"
    elif $SUDO "$APP/scripts/enable-agent-user.sh" --noyau-user "$USER"; then systemctl --user restart noyau || true
    else warn "agent isolation not enabled; later: sudo $APP/scripts/enable-agent-user.sh"; fi
  fi
fi

URL="http://localhost:$PORT"
case "${HOST_ADDR:-0.0.0.0}" in 0.0.0.0|127.0.0.1|localhost|::) PROBE_HOST=127.0.0.1 ;; *) PROBE_HOST="$HOST_ADDR" ;; esac
if [ "$DRY_RUN" = 0 ] && [ "${DETACHED:-0}" = 1 ]; then
  nohup "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" start --data "$DATA" >> "$DATA/noyau.log" 2>&1 &
fi
UP=0
if [ "$DRY_RUN" = 0 ] && { [ "$WITH_SERVICE" = 1 ] || [ "${DETACHED:-0}" = 1 ]; }; then
  say "Starting"
  for _ in $(seq 1 90); do
    if curl -fsSk -o /dev/null "http://$PROBE_HOST:$PORT/api/auth/profiles" 2>/dev/null; then UP=1; break; fi
    sleep 1
  done
  [ "$UP" = 1 ] || warn "Noyau is not answering yet: \"noyau doctor\" shows what to fix."
fi

# Opt-in: it adds a certificate to the browsers. The command lists every change, then asks before the first one.
EASY_STATUS=""
if [ "$UP" = 1 ] && [ "$WITH_SERVICE" = 1 ] && [ "$BEHIND_PROXY" != true ] && [ "$EASY_ADDRESS" != no ] && tty_ok; then EASY_STATUS="$(noyau_cli easy-address status 2>/dev/null || true)"; fi
if [ "$EASY_ADDRESS" = yes ] && [[ "$EASY_STATUS" == *": not available"* ]]; then warn "$EASY_STATUS"; fi
if [[ "$EASY_STATUS" == *": off"* ]]; then
  if [ "$EASY_ADDRESS" = ask ]; then
    case "$(ask "Open Noyau at https://noyau.local on this computer, without a port or a browser warning? It needs this computer's password or an administrator's agreement. y/n" n)" in y*|Y*) EASY_ADDRESS=yes ;; *) EASY_ADDRESS=no ;; esac
  fi
  if [ "$EASY_ADDRESS" = yes ]; then
    noyau_cli easy-address enable </dev/tty || warn "easy address not fully on; try again later: noyau easy-address enable"
  fi
fi

ELAPSED=$(( $(date +%s) - STARTED_AT ))
say "Noyau installed in $((ELAPSED / 60)) min $((ELAPSED % 60)) s: $URL"
if [ "$UP" = 1 ]; then
  # First launch: shows the setup code and opens the browser on the administrator account creation.
  if [ "$WITH_OPEN" = 1 ] && { [ "$OS" = Darwin ] || [ "$WSL" = 1 ] || [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; }; then
    "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" open --setup --port "$PORT" --data "$DATA" || true
  else
    "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" open --setup --port "$PORT" --data "$DATA" --print || true
  fi
  echo
  echo "On your phone (same Wi-Fi):"
  "$NODE_BIN" "$APP/apps/server/bin/noyau.mjs" qr --port "$PORT" --data "$DATA" || true
  echo
  echo "Trouble: noyau doctor · update: noyau update · uninstall: noyau uninstall"
fi
if [ "$WITH_SERVICE" = 0 ] && [ "${DETACHED:-0}" = 0 ]; then
  # --no-service: nothing runs yet; full path while the current terminal's PATH lacks ~/.local/bin.
  CLI="$([ "${PATH_ADDED:-0}" = 1 ] && echo "$BIN_DIR/noyau" || echo noyau)"
  DATA_ARG="$([ "$DATA" = "$HOME/.noyau/data" ] || printf ' --data %q' "$DATA")"
  echo
  echo "No service installed (--no-service). To start Noyau:"
  echo "  $CLI start$DATA_ARG"
  echo "then, in another terminal, first launch: $CLI open --setup$DATA_ARG"
  echo "Automatic start later: $CLI service install$DATA_ARG"
fi
