#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# "Exposure behind a reverse proxy" proof: Caddy (HTTPS, tls internal) in front of the Noyau Docker image,
# then `noyau expose check` calls https://noyau.test like a phone: certificate, Secure cookie, proxy headers, WebSocket.
#   test/exposure-e2e/run.sh                 # builds the repo image (noyau:exposure-e2e)
#   NOYAU_E2E_IMAGE=noyau:e2e test/exposure-e2e/run.sh   # image already built
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE="${NOYAU_E2E_IMAGE:-noyau:exposure-e2e}"
ID="xp$$"
NET="noyau-$ID" APP="noyau-$ID" PROXY="caddy-$ID" BROKEN="caddy-broken-$ID"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/noyau-exposure-e2e.XXXXXX")"
cleanup() { docker rm -f "$APP" "$PROXY" "$BROKEN" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

[ -n "${NOYAU_E2E_IMAGE:-}" ] || docker build -q -t "$IMAGE" "$ROOT" >/dev/null
docker network create "$NET" >/dev/null

# "Reverse proxy" mode via the environment, as in docker-compose.yml: Noyau over HTTP, trusting the Docker network.
docker run -d --name "$APP" --network "$NET" --memory 2g \
  -e NOYAU_EXPOSURE=proxy -e NOYAU_BEHIND_PROXY=true -e NOYAU_PUBLIC_URL=https://noyau.test \
  -e "NOYAU_TRUST_PROXY=loopback, uniquelocal" -e NOYAU_ALLOWED_HOSTS=broken.test "$IMAGE" >/dev/null

printf 'noyau.test {\n\ttls internal\n\treverse_proxy %s:4242\n}\n' "$APP" > "$WORK/Caddyfile"
# Misconfigured proxy: no HTTPS seen by Noyau (X-Forwarded-Proto overwritten); the check must say so.
# broken.test is an allowed name, so the host guard (421) does not hide the proxy fault.
printf 'broken.test {\n\ttls internal\n\treverse_proxy %s:4242 {\n\t\theader_up X-Forwarded-Proto http\n\t}\n}\n' "$APP" > "$WORK/Caddyfile.broken"
docker run -d --name "$PROXY" --network "$NET" --network-alias noyau.test -v "$WORK/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2 >/dev/null
docker run -d --name "$BROKEN" --network "$NET" --network-alias broken.test -v "$WORK/Caddyfile.broken:/etc/caddy/Caddyfile:ro" caddy:2 >/dev/null

echo "Waiting for Noyau and Caddy…"
for _ in $(seq 1 90); do
  docker exec "$APP" test -s /data/instance-id 2>/dev/null \
    && docker exec "$PROXY" test -s /data/caddy/pki/authorities/local/root.crt 2>/dev/null \
    && docker exec "$BROKEN" test -s /data/caddy/pki/authorities/local/root.crt 2>/dev/null && break
  sleep 1
done
# Phones trust Let's Encrypt; here, Caddy's internal CA plays that role.
docker cp "$PROXY:/data/caddy/pki/authorities/local/root.crt" "$WORK/caddy-root.crt"
docker cp "$BROKEN:/data/caddy/pki/authorities/local/root.crt" "$WORK/caddy-broken-root.crt"
cat "$WORK/caddy-root.crt" "$WORK/caddy-broken-root.crt" > "$WORK/roots.crt"
# Via stdin rather than docker cp: the file then belongs to the container's noyau user, so it is readable.
docker exec -i "$APP" sh -c 'cat > /tmp/caddy-roots.crt' < "$WORK/roots.crt"
for _ in $(seq 1 60); do docker exec "$APP" curl -fsS -o /dev/null http://127.0.0.1:4242/api/exposure/probe 2>/dev/null && break; sleep 1; done

check() { docker exec -e NODE_EXTRA_CA_CERTS=/tmp/caddy-roots.crt "$APP" node /app/apps/server/bin/noyau.mjs expose check "$@" --data /data; }

echo "=== Correct proxy: https://noyau.test ==="
set +e
out="$(check)"; code=$?
set -e
echo "$out"
[ "$code" -eq 0 ] || { echo "FAILED: the check should have passed (code $code)."; exit 1; }
for label in "Access" "Certificate" "Cookies" "Proxy headers" "WebSocket"; do
  echo "$out" | grep -Eq "^  OK +$label" || { echo "FAILED: $label is not OK."; exit 1; }
done
echo "$out" | grep -q "WARNING\|FAILED" && { echo "FAILED: unexpected warning."; exit 1; }

echo "=== Misconfigured proxy: https://broken.test ==="
set +e
out="$(check https://broken.test)"; code=$?
set -e
echo "$out"
[ "$code" -ne 0 ] || { echo "FAILED: the check should have failed."; exit 1; }
echo "$out" | grep -Eq "^  FAILED +Proxy headers +Noyau sees the request as HTTP" || { echo "FAILED: missing X-Forwarded-Proto header not detected."; exit 1; }

echo "=== Probe: real visitor address seen by Noyau ==="
seen="$(docker run --rm --network "$NET" -v "$WORK/caddy-root.crt:/root.crt:ro" curlimages/curl:latest -fsS --cacert /root.crt https://noyau.test/api/exposure/probe 2>/dev/null || docker exec -e NODE_EXTRA_CA_CERTS=/tmp/caddy-roots.crt "$APP" node -e 'fetch("https://noyau.test/api/exposure/probe").then((r) => r.text()).then(console.log)')"
echo "$seen"
echo "$seen" | grep -q '"protocol":"https","host":"noyau.test","forwarded":true' || { echo "FAILED: proxy headers not applied."; exit 1; }
echo "OK: exposure behind Caddy verified end to end."
