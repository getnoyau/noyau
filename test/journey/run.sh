#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Full user journey on a blank Ubuntu 24.04 desktop-like machine (container with systemd, sudo user), against the REAL
# public channel: the command shown on getnoyau.com, the latest signed GitHub release, real Claude Code install.
#   test/journey/run.sh                 # install + browser journey (Playwright from the host) + desktop .deb
#   JOURNEY_KEEP=1 test/journey/run.sh  # keep the machine running afterwards (https://127.0.0.1:5340)
# Nothing is published; the machine is removed at the end unless JOURNEY_KEEP=1.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
NAME="noyau-journey"
PORT="${JOURNEY_PORT:-5340}"
OUT="${JOURNEY_OUT:-$ROOT/.data/journey}"
IMAGE="noyau-journey-ubuntu24"
INSTALL_CMD="${JOURNEY_INSTALL:-curl -fsSL https://getnoyau.com/install.sh | sh}"
mkdir -p "$OUT"
cleanup() { [ "${JOURNEY_KEEP:-0}" = 1 ] || [ "${JOURNEY_REUSE:-0}" = 1 ] || docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

printf 'FROM ubuntu:24.04\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv dbus dbus-user-session libpam-systemd sudo curl ca-certificates procps xvfb xauth socat >/dev/null && rm -rf /var/lib/apt/lists/*\nRUN useradd -m -s /bin/bash alice && echo "alice ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/alice && chmod 440 /etc/sudoers.d/alice\nSTOPSIGNAL SIGRTMIN+3\nCMD ["/sbin/init"]\n' \
  | docker build -q -t "$IMAGE" - >/dev/null
if [ "${JOURNEY_REUSE:-0}" != 1 ]; then
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --hostname ubuntu-journey --memory 6g --privileged --cgroupns=private --tmpfs /run --tmpfs /run/lock \
  -p "127.0.0.1:$PORT:4250" "$IMAGE" >/dev/null
for _ in $(seq 1 30); do docker exec "$NAME" systemctl is-system-running 2>/dev/null | grep -Eq 'running|degraded' && break; sleep 1; done
# A real login session for alice (user systemd manager), as on a desktop.
docker exec "$NAME" loginctl enable-linger alice

echo "=== 1. Public install command, as alice: $INSTALL_CMD"
start=$(date +%s)
set +e
docker exec "$NAME" su -l alice -c "$INSTALL_CMD" > "$OUT/install.log" 2>&1
code=$?
set -e
grep -vi "setup-code=\|code d'installation" "$OUT/install.log" | tail -25
echo "install exit=$code in $(( $(date +%s) - start ))s"
[ "$code" = 0 ] || { echo "JOURNEY_FAIL install"; exit 1; }
fi

# Noyau listens on the machine's loopback only (default): relay it so the host browser acts as the machine's own browser.
docker exec "$NAME" bash -c 'systemctl is-active -q journey-relay || systemd-run --unit journey-relay socat TCP-LISTEN:4250,fork,reuseaddr TCP:127.0.0.1:4243 >/dev/null'
for _ in $(seq 1 60); do curl -fsSk "https://127.0.0.1:$PORT/version.json" >/dev/null 2>&1 && break; sleep 1; done
echo "served: $(curl -fsSk "https://127.0.0.1:$PORT/version.json")"
docker exec "$NAME" su -l alice -c 'export PATH="$HOME/.local/bin:$PATH"; noyau doctor; command -v claude && claude --version' 2>&1 | tail -20 || true

echo "=== 2. Browser journey (Playwright on the host)"
export JOURNEY_URL="https://127.0.0.1:$PORT" JOURNEY_OUT="$OUT"
JOURNEY_SETUP_CODE="$(docker exec "$NAME" su -l alice -c 'cat ~/.noyau/data/setup-code 2>/dev/null')" \
  npx playwright test --config "$HERE/playwright.config.mjs" ${JOURNEY_GREP:+-g "$JOURNEY_GREP"}

# Launches the desktop app as alice on a virtual display and drives it through DevTools: connect page, then local Noyau.
desktop_run() {
  local bin="$1" label="$2"
  docker cp "$HERE/desktop-cdp.mjs" "$NAME:/tmp/desktop-cdp.mjs"
  docker exec "$NAME" bash -c 'pkill -f [r]emote-debugging-port=9333 || true; mkdir -p /tmp/desktop-shots && chmod 777 /tmp/desktop-shots'
  docker exec -d "$NAME" su -l alice -c "xvfb-run -a -s '-screen 0 1280x800x24' $bin --no-sandbox --remote-debugging-port=9333 > /tmp/desktop-$label.log 2>&1"
  set +e
  docker exec "$NAME" su -l alice -c 'NODE=$(ls -d ~/.nvm/versions/node/*/bin 2>/dev/null | tail -1)/node; [ -x "$NODE" ] || NODE=node; "$NODE" /tmp/desktop-cdp.mjs /tmp/desktop-shots'
  local code=$?
  set -e
  mkdir -p "$OUT/$label"
  docker cp "$NAME:/tmp/desktop-shots/." "$OUT/$label/" >/dev/null 2>&1 || true
  docker exec "$NAME" bash -c "pkill -f [r]emote-debugging-port=9333; tail -15 /tmp/desktop-$label.log" || true
  [ "$code" = 0 ] || { echo "JOURNEY_FAIL desktop $label"; exit 1; }
}

if [ -n "${JOURNEY_DEB:-}" ]; then
  echo "=== 3. Desktop app (.deb) on the same machine"
  docker cp "$JOURNEY_DEB" "$NAME:/tmp/noyau.deb"
  docker exec "$NAME" bash -c 'apt-get update -qq >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq /tmp/noyau.deb >/dev/null && dpkg -s noyau-desktop | grep -E "^(Package|Version|Status|Depends)"; ls /usr/share/applications | grep -i noyau; ls /usr/share/icons/hicolor/*/apps | grep -ci noyau'
  desktop_run "/opt/Noyau/noyau-desktop" deb
fi

if [ -n "${JOURNEY_APPIMAGE:-}" ]; then
  echo "=== 4. Desktop app (AppImage) on the same machine"
  docker cp "$JOURNEY_APPIMAGE" "$NAME:/home/alice/Noyau.AppImage"
  docker exec "$NAME" bash -c 'chown alice: /home/alice/Noyau.AppImage && chmod +x /home/alice/Noyau.AppImage'
  # No FUSE in a container: the AppImage runs from its extracted copy, the same code path users get without libfuse2.
  desktop_run "/home/alice/Noyau.AppImage --appimage-extract-and-run" appimage
fi
echo "JOURNEY_OK"
