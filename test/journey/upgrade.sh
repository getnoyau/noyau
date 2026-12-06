#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Upgrade without data loss on a blank Ubuntu 24.04 machine (systemd, sudo user): install an old signed release with its
# own installer, create data, run `noyau update` (latest signed release), then check that every record is still there.
#   test/journey/upgrade.sh                        # v0.282.0 -> latest
#   UPGRADE_FROM=v0.290.2 test/journey/upgrade.sh
#   UPGRADE_KEEP=1 test/journey/upgrade.sh         # keep the machine afterwards
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
NAME="noyau-upgrade"
FROM="${UPGRADE_FROM:-v0.282.0}"
OUT="${JOURNEY_OUT:-$ROOT/.data/journey}/upgrade"
IMAGE="noyau-journey-ubuntu24"
mkdir -p "$OUT"
cleanup() { [ "${UPGRADE_KEEP:-0}" = 1 ] || docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

printf 'FROM ubuntu:24.04\nRUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv dbus dbus-user-session libpam-systemd sudo curl ca-certificates procps xvfb xauth socat >/dev/null && rm -rf /var/lib/apt/lists/*\nRUN useradd -m -s /bin/bash alice && echo "alice ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/alice && chmod 440 /etc/sudoers.d/alice\nSTOPSIGNAL SIGRTMIN+3\nCMD ["/sbin/init"]\n' \
  | docker build -q -t "$IMAGE" - >/dev/null
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --hostname ubuntu-upgrade --memory 5g --privileged --cgroupns=private --tmpfs /run --tmpfs /run/lock "$IMAGE" >/dev/null
for _ in $(seq 1 30); do docker exec "$NAME" systemctl is-system-running 2>/dev/null | grep -Eq 'running|degraded' && break; sleep 1; done
docker exec "$NAME" loginctl enable-linger alice
as_alice() { docker exec "$NAME" su -l alice -c "export PATH=\"\$HOME/.local/bin:\$PATH\"; $1"; }

# The token goes into a header file inside the machine: it is never printed.
API='api() { m=$1; p=$2; shift 2; curl -fsSk -X "$m" -H @/tmp/noyau-auth -H "content-type: application/json" "https://127.0.0.1:4243$p" "$@"; }
wait_up() { for _ in $(seq 1 120); do curl -fsSk https://127.0.0.1:4243/version.json >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
printf "authorization: Bearer %s\n" "$(cat ~/.noyau/data/access-token)" > /tmp/noyau-auth; chmod 600 /tmp/noyau-auth'

echo "=== 1. Install $FROM with its own installer"
set +e
as_alice "curl -fsSL https://raw.githubusercontent.com/getnoyau/noyau/$FROM/scripts/install.sh | NOYAU_REF=$FROM bash -s -- --engines none --no-open" > "$OUT/install-$FROM.log" 2>&1
code=$?
set -e
grep -vi "setup-code=\|code d'installation" "$OUT/install-$FROM.log" | tail -8
[ "$code" = 0 ] || { echo "UPGRADE_FAIL install $FROM"; exit 1; }

echo "=== 2. Data on $FROM"
as_alice "$API
wait_up || { echo 'server not up'; exit 1; }
curl -fsSk https://127.0.0.1:4243/version.json; echo
api POST /api/profiles -d '{\"name\":\"Lou\",\"password\":\"Upgrade-canary-42\",\"role\":\"user\"}' >/dev/null && echo 'profile Lou created'
api POST /api/todos -d '{\"text\":\"Upgrade canary todo\"}' >/dev/null && echo 'todo created'
api POST /api/sessions -d '{\"assistant\":\"shell\",\"name\":\"Upgrade canary agent\"}' >/dev/null && echo 'agent created'
api POST /api/projects -d '{\"name\":\"Upgrade canary project\"}' >/dev/null && echo 'project created' || echo 'project route refused (older API)'
ls ~/.noyau/data | sort > /tmp/files-before; wc -l < /tmp/files-before" | tee "$OUT/before.txt"

echo "=== 3. noyau update (latest signed release)"
set +e
as_alice "noyau update" > "$OUT/update.log" 2>&1
code=$?
set -e
tail -25 "$OUT/update.log"
[ "$code" = 0 ] || { echo "UPGRADE_FAIL update exit=$code"; exit 1; }

echo "=== 4. After the update"
as_alice "$API
systemctl --user is-active noyau || noyau service restart
wait_up || { echo 'server not up after update'; journalctl --user -u noyau -n 40 --no-pager; exit 1; }
curl -fsSk https://127.0.0.1:4243/version.json; echo
fail=0
api GET /api/profiles | grep -q '\"Lou\"' && echo 'OK profile Lou' || { echo 'LOST profile Lou'; fail=1; }
api GET /api/todos | grep -q 'Upgrade canary todo' && echo 'OK todo' || { echo 'LOST todo'; fail=1; }
api GET /api/sessions | grep -q 'Upgrade canary agent' && echo 'OK agent' || { echo 'LOST agent'; fail=1; }
api GET /api/projects | grep -q 'Upgrade canary project' && echo 'OK project' || echo 'project not checked'
ls ~/.noyau/data | sort > /tmp/files-after
comm -23 /tmp/files-before /tmp/files-after | sed 's/^/MISSING data file: /'
curl -fsSk https://127.0.0.1:4243/ | grep -qi '<div id=\"root\"\\|<script' && echo 'OK web app served' || { echo 'web app not served'; fail=1; }
noyau doctor 2>&1 | tail -12
exit \$fail" | tee "$OUT/after.txt"
echo "UPGRADE_OK $FROM -> $(docker exec "$NAME" su -l alice -c 'cat ~/.noyau/app/package.json' | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -1)"
