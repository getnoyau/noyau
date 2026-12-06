#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Noyau server and a separate client joined only through a Tailscale tailnet (ephemeral nodes).
# Usage: NOYAU_TS_AUTHKEY=tskey-auth-... scripts/install-matrix/tailscale.sh [repo dir]   (Docker with /dev/net/tun)
set -uo pipefail
KEY="${NOYAU_TS_AUTHKEY:?set NOYAU_TS_AUTHKEY to a reusable, ephemeral Tailscale auth key}"
IMG=noyau-ts-test
SRC="${1:-$(cd "$(dirname "$0")/../.." && pwd)}"
ok() { echo "OK $*"; }
ko() { echo "KO $*"; FAIL=1; }
FAIL=0
cleanup() {
  for n in srv cli; do docker exec ts-$n tailscale logout >/dev/null 2>&1 || true; done
  docker rm -f noyau-ts-srv ts-srv ts-cli >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
echo "build image"; docker build -q -t $IMG "$SRC" >/dev/null || { echo "build failed"; exit 1; }
for n in srv cli; do
  docker run -d --name ts-$n --hostname noyau-ts-$n --cap-add NET_ADMIN --cap-add NET_RAW --device /dev/net/tun \
    -e TS_AUTHKEY="$KEY" -e TS_HOSTNAME=noyau-ts-$n -e TS_USERSPACE=false -e TS_EXTRA_ARGS=--accept-dns=false \
    tailscale/tailscale:stable >/dev/null
done
SRV=""; for _ in $(seq 1 60); do SRV="$(docker exec ts-srv tailscale ip -4 2>/dev/null | head -1)"; [ -n "$SRV" ] && docker exec ts-cli tailscale ip -4 >/dev/null 2>&1 && break; sleep 1; done
[ -n "$SRV" ] && ok "tailnet up, server $SRV" || { ko "tailnet join"; docker logs --tail 20 ts-srv; exit 1; }
docker run -d --name noyau-ts-srv --network container:ts-srv $IMG >/dev/null
for _ in $(seq 1 90); do docker exec noyau-ts-srv curl -fsS -o /dev/null http://127.0.0.1:4242/version.json 2>/dev/null && break; sleep 1; done
docker exec ts-cli tailscale ping -c 3 "$SRV" >/dev/null 2>&1 && ok "tailscale ping" || ko "tailscale ping"

CODE="$(docker exec noyau-ts-srv cat /data/setup-code 2>/dev/null)"
docker run --rm -i --network container:ts-cli -e SRV="$SRV" -e CODE="$CODE" --entrypoint bash $IMG -s <<'EOF' || FAIL=1
set -u; F=0
ok() { echo "OK $*"; }; ko() { echo "KO $*"; F=1; }
JAR=$(mktemp); B="https://$SRV:4243"
curl -fsSkL --max-time 10 "http://$SRV:4242/version.json" | grep -q "\"version\"" && ok "http 4242 redirects to https over tailnet" || ko "http 4242 over tailnet"
curl -fsSk --max-time 10 "$B/version.json" | grep -q '"version"' && ok "https 4243 over tailnet" || ko "https 4243 over tailnet"
PIN=$(echo | openssl s_client -connect "$SRV:4243" 2>/dev/null | openssl x509 -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)
[ -n "$PIN" ] && ok "certificate pin readable sha256/$PIN" || ko "certificate pin"
post() { curl -sSk --max-time 20 -c "$JAR" -b "$JAR" -H 'content-type: application/json' -H "origin: $B" -d "$2" "$B$1"; }
get() { curl -sSk --max-time 20 -c "$JAR" -b "$JAR" -H "origin: $B" "$B$1"; }
PW="ts-$(head -c 9 /dev/urandom | od -An -tx1 | tr -d ' \n')"
post /api/setup "{\"code\":\"$CODE\",\"name\":\"Alice\",\"password\":\"$PW\",\"remember\":true}" | grep -q '"profile"\|"ok"' && ok "first account from client" || ko "first account from client"
rm -f "$JAR"; JAR=$(mktemp)
post /api/auth "{\"identifier\":\"alice\",\"password\":\"$PW\"}" | grep -q '"profile"' && ok "login from client" || ko "login from client"
P=$(post /api/projects '{"name":"Tailnet project"}'); echo "$P" | grep -q 'Tailnet project' && ok "project created" || { ko "project created"; echo "$P" | head -c 300; echo; }
PID=$(echo "$P" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log((j.project||j).id||"")}catch{console.log("")}})')
T=$(post /api/todos "{\"text\":\"Task over Tailscale\",\"projectId\":\"$PID\"}"); echo "$T" | grep -q 'Task over Tailscale' && ok "task created" || { ko "task created"; echo "$T" | head -c 300; echo; }
get /api/todos | grep -q 'Task over Tailscale' && ok "task listed" || ko "task listed"
exit $F
EOF
docker exec noyau-ts-srv sh -c 'ls /data' >/dev/null && ok "server data dir"
[ $FAIL = 0 ] && echo TAILSCALE_OK || echo TAILSCALE_FAIL
