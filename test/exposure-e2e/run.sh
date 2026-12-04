#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Preuve « exposition derrière un reverse proxy » : Caddy (HTTPS, tls internal) devant l'image Docker de Noyau,
# puis `noyau expose check` appelle https://noyau.test comme un téléphone : certificat, cookie Secure, en-têtes proxy, WebSocket.
#   test/exposure-e2e/run.sh                 # construit l'image du dépôt (noyau:exposure-e2e)
#   NOYAU_E2E_IMAGE=noyau:e2e test/exposure-e2e/run.sh   # image déjà construite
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

# Mode « reverse proxy » par l'environnement, comme docker-compose.yml : Noyau en HTTP, confiance au réseau Docker.
docker run -d --name "$APP" --network "$NET" --memory 2g \
  -e NOYAU_EXPOSURE=proxy -e NOYAU_BEHIND_PROXY=true -e NOYAU_PUBLIC_URL=https://noyau.test \
  -e "NOYAU_TRUST_PROXY=loopback, uniquelocal" "$IMAGE" >/dev/null

printf 'noyau.test {\n\ttls internal\n\treverse_proxy %s:4242\n}\n' "$APP" > "$WORK/Caddyfile"
# Proxy mal réglé : pas de HTTPS vu par Noyau (X-Forwarded-Proto écrasé) ; la vérification doit le dire.
printf 'broken.test {\n\ttls internal\n\treverse_proxy %s:4242 {\n\t\theader_up X-Forwarded-Proto http\n\t}\n}\n' "$APP" > "$WORK/Caddyfile.broken"
docker run -d --name "$PROXY" --network "$NET" --network-alias noyau.test -v "$WORK/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2 >/dev/null
docker run -d --name "$BROKEN" --network "$NET" --network-alias broken.test -v "$WORK/Caddyfile.broken:/etc/caddy/Caddyfile:ro" caddy:2 >/dev/null

echo "Attente de Noyau et de Caddy…"
for _ in $(seq 1 90); do
  docker exec "$APP" test -s /data/instance-id 2>/dev/null \
    && docker exec "$PROXY" test -s /data/caddy/pki/authorities/local/root.crt 2>/dev/null \
    && docker exec "$BROKEN" test -s /data/caddy/pki/authorities/local/root.crt 2>/dev/null && break
  sleep 1
done
# Les téléphones font confiance à Let's Encrypt ; ici, l'autorité interne de Caddy joue ce rôle.
docker cp "$PROXY:/data/caddy/pki/authorities/local/root.crt" "$WORK/caddy-root.crt"
docker cp "$BROKEN:/data/caddy/pki/authorities/local/root.crt" "$WORK/caddy-broken-root.crt"
cat "$WORK/caddy-root.crt" "$WORK/caddy-broken-root.crt" > "$WORK/roots.crt"
# Via stdin plutôt que docker cp : le fichier appartient alors à l'utilisateur noyau du conteneur, donc lisible.
docker exec -i "$APP" sh -c 'cat > /tmp/caddy-roots.crt' < "$WORK/roots.crt"
for _ in $(seq 1 60); do docker exec "$APP" curl -fsS -o /dev/null http://127.0.0.1:4242/api/exposure/probe 2>/dev/null && break; sleep 1; done

check() { docker exec -e NODE_EXTRA_CA_CERTS=/tmp/caddy-roots.crt "$APP" node /app/apps/server/bin/noyau.mjs expose check "$@" --data /data; }

echo "=== Proxy correct : https://noyau.test ==="
set +e
out="$(check)"; code=$?
set -e
echo "$out"
[ "$code" -eq 0 ] || { echo "ÉCHEC : la vérification devait réussir (code $code)."; exit 1; }
for label in "Accès" "Certificat" "Cookies" "En-têtes proxy" "WebSocket"; do
  echo "$out" | grep -Eq "^  OK +$label" || { echo "ÉCHEC : « $label » n'est pas OK."; exit 1; }
done
echo "$out" | grep -q "ATTENTION\|ÉCHEC" && { echo "ÉCHEC : avertissement inattendu."; exit 1; }

echo "=== Proxy mal réglé : https://broken.test ==="
set +e
out="$(check https://broken.test)"; code=$?
set -e
echo "$out"
[ "$code" -ne 0 ] || { echo "ÉCHEC : la vérification devait échouer."; exit 1; }
echo "$out" | grep -Eq "^  ÉCHEC +En-têtes proxy +Noyau voit la requête en HTTP" || { echo "ÉCHEC : en-tête X-Forwarded-Proto manquant non détecté."; exit 1; }

echo "=== Sonde : adresse réelle du visiteur vue par Noyau ==="
seen="$(docker run --rm --network "$NET" -v "$WORK/caddy-root.crt:/root.crt:ro" curlimages/curl:latest -fsS --cacert /root.crt https://noyau.test/api/exposure/probe 2>/dev/null || docker exec -e NODE_EXTRA_CA_CERTS=/tmp/caddy-roots.crt "$APP" node -e 'fetch("https://noyau.test/api/exposure/probe").then((r) => r.text()).then(console.log)')"
echo "$seen"
echo "$seen" | grep -q '"protocol":"https","host":"noyau.test","forwarded":true' || { echo "ÉCHEC : en-têtes proxy non appliqués."; exit 1; }
echo "OK : exposition derrière Caddy vérifiée de bout en bout."
