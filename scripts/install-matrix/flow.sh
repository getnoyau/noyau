#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Parcours d'un utilisateur sur une machine vierge, lancé dans le conteneur par run.sh (jamais sur l'hôte) :
# commande publique telle qu'affichée → Noyau répond → premier compte → mise à jour → désinstallation.
# Variables : FLOW_EXPECT (ok | refus), FLOW_UPDATE (1/0), FLOW_SERVICE (systemd | aucun).
# With systemd: re-running the installer with another port keeps data, and a reinstall after uninstall finds them again.
set -uo pipefail
INSTALL_CMD='curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/main/scripts/install.sh | sh'
ok() { echo "E2E_$1=ok"; }
P=4242
get() { curl -fsSk --max-time 10 "https://127.0.0.1:$P$1" 2>/dev/null || curl -fsS --max-time 10 "http://127.0.0.1:$P$1" 2>/dev/null; }
post() { curl -sSk --max-time 20 -c "$JAR" -b "$JAR" -H 'content-type: application/json' -H "origin: https://127.0.0.1:$P" -d "$2" "https://127.0.0.1:$P$1"; }
login_ok() { rm -f "$JAR"; JAR="$(mktemp)"; post /api/auth "{\"identifier\":\"alice\",\"password\":\"$password\"}" | grep -q '"profile"'; }
wait_up() { for _ in $(seq 1 90); do [ -n "$(version)" ] && return 0; sleep 1; done; return 1; }
version() { get /version.json | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p'; }
wait_version() { for _ in $(seq 1 120); do [ "$(version)" = "$1" ] && return 0; sleep 1; done; return 1; }
JAR="$(mktemp)"
echo "Utilisateur : $(id -un) ($(id -u)), sudo : $(command -v sudo || echo absent), node : $(command -v node || echo absent), git : $(command -v git || echo absent)"

start=$(date +%s)
echo "+ $INSTALL_CMD"
sh -c "$INSTALL_CMD" 2>&1 | tee /tmp/install.log
code=${PIPESTATUS[0]}
echo "E2E_SECONDS=$(( $(date +%s) - start ))"
if [ "${FLOW_EXPECT:-ok}" = refus ]; then
  # Sans droits pour installer les prérequis : arrêt immédiat, message qui dit quoi faire, rien d'installé.
  [ "$code" != 0 ] && grep -q "sudo" /tmp/install.log && ! grep -qi "verrou\|lock file\|Permission denied\|are you root" /tmp/install.log && ok REFUS_CLAIR
  [ ! -e "$HOME/.noyau/app" ] && ok RIEN_INSTALLE
  exit 0
fi
[ "$code" = 0 ] && ok INSTALL
# Nouveau terminal : la commande noyau doit être trouvée sans rien faire de plus.
bash -ic 'command -v noyau' >/dev/null 2>&1 && ok PATH
export PATH="$HOME/.local/bin:$PATH"

before="$(version)"
echo "version.json : $before"
[ -n "$before" ] && ok REPOND
if [ "${FLOW_SERVICE:-aucun}" = systemd ]; then
  systemctl --user is-active noyau && systemctl --user is-enabled noyau && ok SERVICE
  [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" = yes ] && ok LINGER
fi

# Premier compte, comme l'écran de premier lancement : code à usage unique + nom + mot de passe (jetable, propre au banc).
setup_code="$(cat "$HOME/.noyau/data/setup-code" 2>/dev/null)"
password="banc-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
status="$(get /api/auth/profiles)"
echo "profils : $status"
answer="$(post /api/setup "{\"code\":\"$setup_code\",\"name\":\"Alice\",\"password\":\"$password\",\"remember\":true}")"
echo "création du compte : $(printf %s "$answer" | head -c 200 | sed 's/"token":"[^"]*"/"token":"…"/g')"
rm -f "$JAR"; JAR="$(mktemp)"
login="$(post /api/auth "{\"identifier\":\"alice\",\"password\":\"$password\"}")"
printf %s "$login" | grep -q '"profile"' && get /api/auth/profiles | grep -q '"setupNeeded":false' && ok COMPTE

doctor="$(noyau doctor 2>&1)"; printf '%s\n' "$doctor"
printf '%s\n' "$doctor" | grep -qE '✓ (Server|Serveur)' && ! printf '%s\n' "$doctor" | grep '✗' | grep -qviE 'engine|moteur' && ok DOCTOR

if [ "${FLOW_UPDATE:-1}" = 1 ]; then
  # run.sh publishes the next release once this file exists.
  touch /tmp/flow-update-ready
  for _ in $(seq 1 60); do [ -e /tmp/flow-update-go ] && break; sleep 1; done
  echo "+ noyau update"
  noyau update 2>&1 | tail -15
  target="$(git -C "$HOME/.noyau/app" describe --tags --exact-match 2>/dev/null | sed 's/^v//')"
  echo "version installée après mise à jour : $target (avant : $before)"
  if [ "${FLOW_SERVICE:-aucun}" != systemd ]; then
    # Sans service, l'utilisateur relance lui-même : c'est ce que dit « noyau update ».
    pkill -f "$HOME/.noyau/app.previous/bin/noyau.mjs start" 2>/dev/null || pkill -f "noyau.mjs start" || true
    sleep 2
    nohup noyau start >> "$HOME/.noyau/data/noyau.log" 2>&1 &
  fi
  if [ -n "$target" ] && [ "$target" != "$before" ] && wait_version "$target"; then
    rm -f "$JAR"; JAR="$(mktemp)"
    post /api/auth "{\"identifier\":\"alice\",\"password\":\"$password\"}" | grep -q '"profile"' && ok MISE_A_JOUR
  fi
  echo "version servie : $(version)"
fi

if [ "${FLOW_SERVICE:-aucun}" = systemd ]; then
  # Same public command again, with another port: the app is replaced, the account stays, the old port is released.
  echo "+ $INSTALL_CMD -s -- --port 4300 --https-port 4301"
  sh -c "${INSTALL_CMD% sh} sh -s -- --port 4300 --https-port 4301 --no-open" > /tmp/reinstall.log 2>&1; rc=$?
  tail -5 /tmp/reinstall.log
  P=4300
  [ "$rc" = 0 ] && wait_up && login_ok && P=4242 && [ -z "$(version)" ] && ok REINSTALLE_PORT
  # Without options, a reinstall keeps the chosen port.
  P=4300
  sh -c "$INSTALL_CMD" > /tmp/reinstall2.log 2>&1 && wait_up && login_ok && ok REINSTALLE_GARDE_PORT
fi

echo "+ noyau uninstall --yes"
noyau uninstall --yes 2>&1
sleep 3
[ ! -e "$HOME/.noyau/app" ] && [ ! -e "$HOME/.local/bin/noyau" ] && ! grep -qs '# noyau: PATH' "$HOME/.bashrc" && ok DESINSTALLE
[ -s "$HOME/.noyau/data/profiles.json" ] || [ -n "$(ls -A "$HOME/.noyau/data" 2>/dev/null)" ] && ok DONNEES_GARDEES
[ -z "$(version)" ] && ok ARRETE
if [ "${FLOW_SERVICE:-aucun}" = systemd ]; then
  # Installing again after an uninstall finds the account and the port where they were.
  sh -c "$INSTALL_CMD" > /tmp/reinstall3.log 2>&1 && wait_up && login_ok && get /api/auth/profiles | grep -q '"setupNeeded":false' && ok REINSTALLE_APRES_DESINSTALLATION
  tail -3 /tmp/reinstall3.log
  noyau uninstall --yes >/dev/null 2>&1; sleep 3
fi
if [ "${FLOW_SERVICE:-aucun}" = systemd ]; then
  [ ! -e "$HOME/.config/systemd/user/noyau.service" ] && ok SERVICE_RETIRE
fi
exit 0
