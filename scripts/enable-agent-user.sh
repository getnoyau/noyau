#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Runs Noyau's agents under a separate, unprivileged Unix user (one-time root step). Idempotent; --dry-run prints the plan.
#   sudo scripts/enable-agent-user.sh                 # enable (or repair)
#   sudo scripts/enable-agent-user.sh --dry-run       # show what would be done
#   sudo scripts/enable-agent-user.sh --disable       # back to agents running as the Noyau user (keeps the user and ACLs)
#   sudo scripts/enable-agent-user.sh --disable --purge   # also give files back, remove ACL entries and the user
# Then restart Noyau: systemctl --user restart noyau (as the Noyau user). Design: docs/audits/agent-user-isolation.md.
set -euo pipefail
umask 022

DRY_RUN=0; DISABLE=0; PURGE=0; ROOT_WRITABLE=0
AGENT_USER=noyau-agent
NOYAU_USER="${SUDO_USER:-}"
NOYAU_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
DATA_DIR=""; WORKSPACE=""; NODE_BIN=""; TMUX_BIN=""
CONFIG_DIR=/etc/noyau
CONFIG="$CONFIG_DIR/agent-user.json"
UNIT=/etc/systemd/system/noyau-agent.service
RUN_DIR=/run/noyau-agent

usage() { sed -n '3,8p' "$0" | sed 's/^# \{0,1\}//'; echo "Options: --noyau-user U --agent-user U --noyau-root DIR --data-dir DIR --workspace DIR --node PATH --noyau-root-writable"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --disable) DISABLE=1 ;;
    --purge) PURGE=1 ;;
    --noyau-root-writable) ROOT_WRITABLE=1 ;;
    --noyau-user) NOYAU_USER="$2"; shift ;;
    --agent-user) AGENT_USER="$2"; shift ;;
    --noyau-root) NOYAU_ROOT="$2"; shift ;;
    --data-dir) DATA_DIR="$2"; shift ;;
    --workspace) WORKSPACE="$2"; shift ;;
    --node) NODE_BIN="$2"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Option inconnue : $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

say() { printf '%s\n' "$*"; }
die() { printf 'Erreur : %s\n' "$*" >&2; exit 1; }
# Every change goes through run: printed in dry-run, executed otherwise.
run() { if [ "$DRY_RUN" = 1 ]; then printf '  [dry-run] %s\n' "$*"; else "$@"; fi; }
write_file() { # path mode content
  if [ "$DRY_RUN" = 1 ]; then printf '  [dry-run] écrire %s (%s)\n' "$1" "$2"; printf '%s\n' "$3" | sed 's/^/      /'; return; fi
  local tmp; tmp="$(mktemp "$1.XXXXXX")"; printf '%s\n' "$3" > "$tmp"; chmod "$2" "$tmp"; mv -f "$tmp" "$1"
}

[ "$(uname -s)" = Linux ] || die "Linux uniquement (utilisateurs, ACL POSIX, systemd)."
[ "$DRY_RUN" = 1 ] || [ "$(id -u)" = 0 ] || die "à lancer en root : sudo $0 $*"
[[ "$AGENT_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "nom d'utilisateur des agents invalide."
[ -n "$NOYAU_USER" ] && [ "$NOYAU_USER" != root ] || die "utilisateur de Noyau inconnu : --noyau-user <nom> (lancé sans sudo ?)."
id "$NOYAU_USER" >/dev/null 2>&1 || die "utilisateur $NOYAU_USER introuvable."
[ "$AGENT_USER" != "$NOYAU_USER" ] || die "l'utilisateur des agents doit différer de celui de Noyau."
NOYAU_UID="$(id -u "$NOYAU_USER")"
NOYAU_HOME="$(getent passwd "$NOYAU_USER" | cut -d: -f6)"
NOYAU_ROOT="$(realpath -e "$NOYAU_ROOT")"
[ -f "$NOYAU_ROOT/apps/server/agent-runner.mjs" ] || die "$NOYAU_ROOT ne contient pas Noyau (apps/server/agent-runner.mjs)."

# Values Noyau's own service uses, read from its user unit when not given.
USER_UNIT="$NOYAU_HOME/.config/systemd/user/noyau.service"
unit_env() { [ -f "$USER_UNIT" ] && sed -n "s/^Environment=\"\{0,1\}$1=\([^\"]*\)\"\{0,1\}$/\1/p" "$USER_UNIT" | tail -n1 | sed "s|%h|$NOYAU_HOME|g"; }
[ -n "$DATA_DIR" ] || DATA_DIR="$(unit_env NOYAU_DATA_DIR || true)"
[ -n "$DATA_DIR" ] || DATA_DIR="$NOYAU_ROOT/.data"
[ -n "$WORKSPACE" ] || WORKSPACE="$(unit_env NOYAU_WORKSPACE_ROOT || true)"
[ -n "$WORKSPACE" ] || WORKSPACE="$NOYAU_HOME/projects"
if [ -z "$NODE_BIN" ] && [ -f "$USER_UNIT" ]; then
  first="$(sed -n 's/^ExecStart=\([^ ]*\).*/\1/p' "$USER_UNIT" | tail -n1)"
  case "$first" in */node) NODE_BIN="$first" ;; esac
fi
[ -n "$NODE_BIN" ] || NODE_BIN="$(command -v node || true)"
[ -x "$NODE_BIN" ] || die "node introuvable : --node /chemin/vers/node."
TMUX_BIN="$(command -v tmux || true)"
[ -x "$TMUX_BIN" ] || die "tmux introuvable."
DATA_DIR="$(realpath -m "$DATA_DIR")"; WORKSPACE="$(realpath -m "$WORKSPACE")"
ACCOUNTS_BASE="$NOYAU_HOME/.local/share/noyau"
AGENT_HOME="/var/lib/$AGENT_USER"

if [ "$DISABLE" = 1 ]; then
  say "Désactivation : les agents retournent sous $NOYAU_USER au prochain redémarrage de Noyau."
  if [ -d /run/systemd/system ] && [ -f "$UNIT" ]; then run systemctl disable --now noyau-agent.service || true; fi
  if [ -f "$UNIT" ]; then run rm -f "$UNIT"; [ -d /run/systemd/system ] && run systemctl daemon-reload; fi
  run rm -f "$CONFIG"
  if [ "$PURGE" = 1 ] && id "$AGENT_USER" >/dev/null 2>&1; then
    # Files the agents created go back to the Noyau user before the ACL entries and the user disappear.
    for dir in "$WORKSPACE" "$ACCOUNTS_BASE" "$DATA_DIR"; do
      [ -d "$dir" ] || continue
      run find "$dir" -xdev -user "$AGENT_USER" -exec chown -h "$NOYAU_USER" {} +
      run setfacl -R -P -x "u:$AGENT_USER" "$dir" 2>/dev/null || true
      run setfacl -R -P -x "d:u:$AGENT_USER" "$dir" 2>/dev/null || true
    done
    for dir in "$NOYAU_HOME" "$NOYAU_ROOT"; do run setfacl -P -x "u:$AGENT_USER" "$dir" 2>/dev/null || true; done
    run setfacl -R -P -x "u:$AGENT_USER" "$NOYAU_ROOT" 2>/dev/null || true
    run userdel -r "$AGENT_USER" || true
  fi
  say "Fait. Redémarre Noyau : sudo -u $NOYAU_USER XDG_RUNTIME_DIR=/run/user/$NOYAU_UID systemctl --user restart noyau"
  exit 0
fi

command -v setfacl >/dev/null || die "setfacl absent : apt install acl (ou dnf install acl)."
version="$("$TMUX_BIN" -V | sed 's/[^0-9.]//g')"
awk -v v="$version" 'BEGIN { split(v, p, "."); exit !((p[1] > 3) || (p[1] == 3 && p[2] >= 3)) }' || die "tmux 3.3 ou plus requis (server-access), trouvé $version."
if [ "$DRY_RUN" = 0 ]; then
  { setfacl -m "u:$NOYAU_USER:r" "$NOYAU_ROOT/package.json" && setfacl -x "u:$NOYAU_USER" "$NOYAU_ROOT/package.json"; } 2>/dev/null || die "le système de fichiers de $NOYAU_ROOT refuse les ACL POSIX."
fi

inside() { case "$2/" in "$1"/*) return 0 ;; esac; return 1; }
say "Utilisateur des agents : $AGENT_USER (maison $AGENT_HOME) ; Noyau : $NOYAU_USER ($NOYAU_ROOT)"
say "Projets : $WORKSPACE ; données de Noyau : $DATA_DIR"
if inside "$WORKSPACE" "$NOYAU_ROOT"; then
  if [ "$ROOT_WRITABLE" = 1 ]; then
    say "ATTENTION : $NOYAU_ROOT (le code que Noyau exécute) sera modifiable par les agents. Un agent peut alors changer le serveur et obtenir les droits de $NOYAU_USER au prochain redémarrage. Préférer une copie de production hors de $WORKSPACE."
  else
    say "Note : $NOYAU_ROOT est dans $WORKSPACE ; il reste en lecture seule pour les agents (--noyau-root-writable pour l'ouvrir, déconseillé)."
  fi
fi
inside "$WORKSPACE" "$DATA_DIR" && ! inside "$NOYAU_ROOT" "$DATA_DIR" && die "$DATA_DIR est dans $WORKSPACE : déplace les données de Noyau (NOYAU_DATA_DIR) hors des projets."

# 1. The user: system account, own group, no password, no sudo.
if ! id "$AGENT_USER" >/dev/null 2>&1; then
  run useradd --system --user-group --home-dir "$AGENT_HOME" --create-home --shell /bin/bash --comment "Noyau agents" "$AGENT_USER"
fi
run install -d -m 0700 -o "$AGENT_USER" -g "$AGENT_USER" "$AGENT_HOME"
AGENT_UID="$(id -u "$AGENT_USER" 2>/dev/null || echo 0)"
# Git identity of the Noyau user, and repositories owned by either user accepted.
name="$(runuser -u "$NOYAU_USER" -- git config --global --get user.name 2>/dev/null || true)"
email="$(runuser -u "$NOYAU_USER" -- git config --global --get user.email 2>/dev/null || true)"
gitconfig="[safe]
	directory = *"
[ -n "$name" ] && gitconfig="$gitconfig
[user]
	name = $name
	email = $email"
write_file "$AGENT_HOME/.gitconfig" 0644 "$gitconfig"
run chown "$AGENT_USER:$AGENT_USER" "$AGENT_HOME/.gitconfig"

A="u:$AGENT_USER"; N="u:$NOYAU_USER"
traverse() { local dir="$1"; while [ "$dir" != / ]; do [ -d "$dir" ] && run setfacl -m "$A:x" "$dir"; dir="$(dirname "$dir")"; done; }
# Read-only trees (tools, Noyau's code): rX now and for what gets added later (nvm installs, updates).
readonly_tree() { [ -d "$1" ] || return 0; run setfacl -R -P -m "$A:rX" "$1"; run find "$1" -xdev -type d -exec setfacl -m "d:$A:rX" {} +; }
# Shared read-write trees: both users, now and for new files (a default ACL also bypasses the umask).
shared_tree() {
  [ -d "$1" ] || run install -d -m 0770 -o "$NOYAU_USER" "$1"
  run setfacl -R -P -m "$A:rwX,$N:rwX" "$1"
  run find "$1" -xdev -type d -exec setfacl -m "d:$A:rwX,d:$N:rwX,d:g::---,d:o::---" {} +
}

# 2. Paths down to what the agents use: traverse only (no listing of the Noyau user's home).
traverse "$WORKSPACE"; traverse "$ACCOUNTS_BASE/x"; traverse "$DATA_DIR/x"; traverse "$NOYAU_ROOT/x"; traverse "$NODE_BIN"

# 3. Tools installed in the Noyau user's home (node, engine CLIs).
for tool in .nvm .local/bin .local/share/claude .bun .cargo/bin .rustup .deno .npm-global .local/share/pnpm .pyenv .cache/ms-playwright; do
  [ -e "$NOYAU_HOME/$tool" ] && { traverse "$NOYAU_HOME/$tool"; readonly_tree "$NOYAU_HOME/$tool"; }
done

# 4. Projects: read-write for both users, except Noyau's own checkout (and its data).
run install -d -m 0750 -o "$NOYAU_USER" "$WORKSPACE"
run setfacl -m "$A:rwx,$N:rwx,d:$A:rwX,d:$N:rwX,d:g::---,d:o::---" "$WORKSPACE"
while IFS= read -r -d '' entry; do
  [ "$entry" = "$NOYAU_ROOT" ] && continue
  inside "$entry" "$NOYAU_ROOT" && die "$NOYAU_ROOT est dans $entry (sous-dossier d'un projet) : disposition non prise en charge, déplace Noyau ou ses données."
  inside "$entry" "$DATA_DIR" && continue
  if [ -d "$entry" ]; then shared_tree "$entry"; else run setfacl -P -m "$A:rw,$N:rw" "$entry"; fi
done < <(find "$WORKSPACE" -mindepth 1 -maxdepth 1 \( -type d -o -type f \) -print0)
# Noyau's code: read-only by default (hooks and helper scripts the agents run), read-write with --noyau-root-writable.
# Its secrets (.data, .env*) stay closed either way.
if inside "$WORKSPACE" "$NOYAU_ROOT" && [ "$ROOT_WRITABLE" = 1 ]; then
  run setfacl -m "$A:rwx,$N:rwx" "$NOYAU_ROOT"
else
  run setfacl -m "$A:rx" "$NOYAU_ROOT"
fi
while IFS= read -r -d '' entry; do
  case "$(basename "$entry")" in .data|.env|.env.*) continue ;; esac
  inside "$entry" "$DATA_DIR" && die "$DATA_DIR est dans $entry : place les données de Noyau directement sous $NOYAU_ROOT/.data ou hors des projets."
  if inside "$WORKSPACE" "$NOYAU_ROOT" && [ "$ROOT_WRITABLE" = 1 ]; then
    if [ -d "$entry" ]; then shared_tree "$entry"; else run setfacl -P -m "$A:rw,$N:rw" "$entry"; fi
  elif [ -d "$entry" ]; then readonly_tree "$entry"
  else run setfacl -P -m "$A:r" "$entry"; fi
done < <(find "$NOYAU_ROOT" -mindepth 1 -maxdepth 1 \( -type d -o -type f \) -print0)

# 5. Engine account folders Noyau manages (logins, transcripts): shared.
for kind in claude-accounts codex-accounts engine-accounts; do shared_tree "$ACCOUNTS_BASE/$kind"; done

# 6. Noyau's data: only the folders agents read or write; the rest (keys, vault, tokens, profiles) stays closed.
for sub in agent-settings engine-privacy uploads agent-skills opencode git-providers/mirrors; do
  [ -d "$DATA_DIR/$sub" ] || run install -d -m 0750 -o "$NOYAU_USER" "$DATA_DIR/$sub"
  traverse "$DATA_DIR/$sub"; readonly_tree "$DATA_DIR/$sub"
  run setfacl -R -P -m "$N:rwX" "$DATA_DIR/$sub"; run find "$DATA_DIR/$sub" -xdev -type d -exec setfacl -m "d:$N:rwX" {} +
done
for sub in launch acp sandbox-homes sandbox-accounts scratch; do shared_tree "$DATA_DIR/$sub"; done

# 7. Service owning the agents' tmux server and running project commands as the agent user.
UNIT_TEXT="# Generated by scripts/enable-agent-user.sh. Agents of Noyau ($NOYAU_USER) run here as $AGENT_USER.
[Unit]
Description=Noyau agents (isolated user $AGENT_USER)
After=network.target

[Service]
Type=simple
User=$AGENT_USER
Group=$AGENT_USER
WorkingDirectory=$AGENT_HOME
Environment=HOME=$AGENT_HOME
Environment=PATH=$(dirname "$NODE_BIN"):$NOYAU_HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=LANG=C.UTF-8
RuntimeDirectory=noyau-agent
RuntimeDirectoryMode=0750
RuntimeDirectoryPreserve=yes
ExecStartPre=+/usr/bin/env setfacl -m $N:x $RUN_DIR
ExecStart=$NODE_BIN $NOYAU_ROOT/apps/server/agent-runner.mjs --socket $RUN_DIR/runner.sock --tmux-socket $RUN_DIR/tmux.sock --noyau-user $NOYAU_USER --tmux $TMUX_BIN --share $ACCOUNTS_BASE/claude-accounts --share $ACCOUNTS_BASE/codex-accounts --share $ACCOUNTS_BASE/engine-accounts
UMask=0007
# Restarting the runner must not kill the agents: tmux and its panes stay.
KillMode=process
Restart=always
RestartSec=2
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target"
write_file "$UNIT" 0644 "$UNIT_TEXT"

run install -d -m 0755 "$CONFIG_DIR"
write_file "$CONFIG" 0644 "{
  \"version\": 1,
  \"enabled\": true,
  \"user\": \"$AGENT_USER\",
  \"uid\": $AGENT_UID,
  \"home\": \"$AGENT_HOME\",
  \"noyauUser\": \"$NOYAU_USER\",
  \"noyauUid\": $NOYAU_UID,
  \"tmuxSocket\": \"$RUN_DIR/tmux.sock\",
  \"runnerSocket\": \"$RUN_DIR/runner.sock\",
  \"enabledAt\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"
}"

if [ -d /run/systemd/system ]; then
  run systemctl daemon-reload
  run systemctl enable noyau-agent.service
  run systemctl restart noyau-agent.service
else
  say "systemd absent : lance toi-même, en tant que $AGENT_USER, la commande ExecStart de $UNIT."
fi

say ""
say "Activé. Redémarre Noyau pour qu'il lance les agents sous $AGENT_USER :"
say "  sudo -u $NOYAU_USER XDG_RUNTIME_DIR=/run/user/$NOYAU_UID systemctl --user restart noyau"
say "Les agents déjà lancés restent dans l'ancien serveur tmux (sous $NOYAU_USER) : Noyau les relance sous $AGENT_USER à leur prochain réveil."
say "Une fois vérifié dans Réglages > Administration, arrête l'ancien serveur : sudo -u $NOYAU_USER tmux kill-server"
say "Retour arrière : sudo $0 --disable"
