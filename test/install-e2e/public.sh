#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Validation avant lancement public : l'export public (publish-public.mjs) servi comme le serait GitHub,
# puis la commande unique sur des machines vierges, docker compose et npx depuis cet export.
#   test/install-e2e/public.sh                         # 5 distributions + compose + npx
#   test/install-e2e/public.sh debian:12 archlinux     # distributions choisies (compose/npx : NOYAU_E2E_EXTRA=0 pour les sauter)
#   NOYAU_E2E_KEEP_IMAGES=1 …                          # garde les images des distributions (sinon supprimées après chaque essai)
# Rien n'est poussé : l'export est un dépôt git local servi en HTTP intelligent (git http-backend), comme GitHub.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# bash lit le script au fil de l'eau : on tourne sur une copie, pour qu'une modification pendant l'essai n'exécute rien de travers.
if [ -z "${NOYAU_E2E_COPY:-}" ]; then
  copy="$(mktemp "${TMPDIR:-/tmp}/noyau-public-e2e-script.XXXXXX")"; cp "$0" "$copy"
  NOYAU_E2E_COPY="$copy" NOYAU_E2E_ROOT="$ROOT" bash "$copy" "$@"; code=$?; rm -f "$copy"; exit $code
fi
ROOT="${NOYAU_E2E_ROOT:-$ROOT}"
IMAGES=("$@")
[ ${#IMAGES[@]} -gt 0 ] || IMAGES=(ubuntu:24.04 debian:12 fedora:41 archlinux:latest opensuse/tumbleweed:latest)
[ "${IMAGES[*]}" != none ] || IMAGES=()   # « none » : compose et npx seulement
ID="pub$$"
NET="noyau-$ID" SRV="noyau-git-$ID" COMPOSE="noyau-compose-$ID"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/noyau-public-e2e.XXXXXX")"
LOGS="${NOYAU_E2E_LOGS:-$WORK/logs}"
mkdir -p "$LOGS"
RESULTS="$LOGS/results.txt"
: > "$RESULTS"
cleanup() {
  docker rm -f "$SRV" >/dev/null 2>&1 || true
  [ -d "$WORK/export" ] && (cd "$WORK/export" && COMPOSE_PROJECT_NAME="$COMPOSE" docker compose down -v --rmi local >/dev/null 2>&1 || true)
  docker network rm "$NET" >/dev/null 2>&1 || true
  [ -n "${NOYAU_E2E_LOGS:-}" ] || rm -rf "$WORK"
}
trap cleanup EXIT

echo "=== Export public ==="
node "$ROOT/scripts/publish-public.mjs" --out "$WORK/export" --fresh | grep -v "^Exclus"
git -C "$WORK/export" add -A
GIT_AUTHOR_NAME=noyau GIT_AUTHOR_EMAIL=noyau@example.invalid GIT_COMMITTER_NAME=noyau GIT_COMMITTER_EMAIL=noyau@example.invalid \
  git -C "$WORK/export" commit -qm "Noyau (export public)"
mkdir -p "$WORK/srv"
git clone -q --bare "$WORK/export" "$WORK/srv/noyau.git"
cp "$WORK/export/scripts/install.sh" "$WORK/srv/install.sh"
chmod -R a+rX "$WORK/srv"
# « GitHub » local : http://git.noyau.test/install.sh et http://git.noyau.test/noyau.git
# Hors de test/*.mjs : node --test l'exécuterait comme un test.
cat > "$WORK/git-http.mjs" <<'JS'
// « GitHub » local pour les essais d'installation : git en HTTP intelligent (git http-backend, clone --depth 1 possible)
// et fichiers bruts (install.sh). Usage : node git-http.mjs <dossier> [port]
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const root = path.resolve(process.argv[2] || ".");
const port = Number(process.argv[3] || 80);

http.createServer((request, response) => {
  const url = new URL(request.url, "http://local");
  if (/\.git(\/|$)/.test(url.pathname)) {
    const cgi = spawn("git", ["http-backend"], {
      env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: decodeURIComponent(url.pathname), QUERY_STRING: url.search.slice(1), REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers["content-type"] || "", CONTENT_LENGTH: request.headers["content-length"] || "", HTTP_CONTENT_ENCODING: request.headers["content-encoding"] || "", REMOTE_ADDR: request.socket.remoteAddress || "" },
    });
    request.pipe(cgi.stdin);
    let head = Buffer.alloc(0), sent = false;
    cgi.stdout.on("data", (chunk) => {
      if (sent) return response.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      let status = 200;
      for (const line of head.subarray(0, end).toString().split("\r\n")) {
        const [name, ...rest] = line.split(":");
        const value = rest.join(":").trim();
        if (name.toLowerCase() === "status") status = Number.parseInt(value, 10);
        else response.setHeader(name, value);
      }
      response.writeHead(status);
      sent = true;
      response.write(head.subarray(end + 4));
    });
    cgi.stdout.on("end", () => response.end());
    cgi.on("error", () => { response.statusCode = 500; response.end(); });
    return;
  }
  const file = path.join(root, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
  fs.createReadStream(file).on("error", () => { response.statusCode = 404; response.end(); }).pipe(response);
}).listen(port, () => console.log(`git-http : ${root} sur le port ${port}`));
JS
docker network create "$NET" >/dev/null
docker run -d --name "$SRV" --network "$NET" --network-alias git.noyau.test -v "$WORK/srv:/srv:ro" -v "$WORK/git-http.mjs:/git-http.mjs:ro" \
  node:22-bookworm sh -c 'git config --global --add safe.directory "*" && exec node /git-http.mjs /srv 80' >/dev/null
for _ in $(seq 1 30); do docker exec "$SRV" curl -fsS -o /dev/null http://127.0.0.1/install.sh 2>/dev/null && break; sleep 1; done
BASE=http://git.noyau.test

for image in "${IMAGES[@]+"${IMAGES[@]}"}"; do
  echo "=== $image ==="
  # Seul prérequis du test : curl, présent sur toute machine de bureau (absent de certaines images minimales).
  case "$image" in
    fedora*) prep="command -v curl >/dev/null || dnf install -y -q curl" ;;
    archlinux*) prep="command -v curl >/dev/null || pacman -Sy --noconfirm --needed curl >/dev/null" ;;
    opensuse*) prep="command -v curl >/dev/null || zypper -n -q in curl" ;;
    *) prep="command -v curl >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates >/dev/null; }" ;;
  esac
  pulled=0; docker image inspect "$image" >/dev/null 2>&1 || pulled=1
  log="$LOGS/${image//[:\/]/-}.log"
  set +e
  docker run --rm --memory 4g --network "$NET" -e HOME=/root -e SHELL=/bin/bash "$image" bash -c "
    set -e
    $prep
    start=\$(date +%s)
    # La commande publique, à l'adresse près : curl -fsSL …/install.sh | sh
    curl -fsSL $BASE/install.sh | NOYAU_INSTALL_URL=$BASE/install.sh NOYAU_REPO=$BASE/noyau.git sh -s -- --no-open --no-engines
    echo \"E2E_SECONDS=\$(( \$(date +%s) - start ))\"
    export PATH=\"\$HOME/.local/bin:\$PATH\"
    version=\$(curl -fsSk https://127.0.0.1:4242/version.json 2>/dev/null || curl -fsS http://127.0.0.1:4242/version.json 2>/dev/null || true)
    echo \"version.json : \$version\"
    printf %s \"\$version\" | grep -q '\"version\"' && echo E2E_VERSION=ok
    # --no-engines : « aucun moteur » est attendu ; tout autre ✗ fait échouer.
    doctor=\$(noyau doctor 2>&1 || true); printf '%s\\n' \"\$doctor\"
    printf '%s\\n' \"\$doctor\" | grep -q '✓ Serveur' && ! printf '%s\\n' \"\$doctor\" | grep '✗' | grep -qv 'moteur' && echo E2E_DOCTOR=ok
    printf %s \"\$version\" | grep -q '\"version\"' || { echo '--- noyau.log ---'; tail -40 \"\$HOME/.noyau/data/noyau.log\" 2>/dev/null || true; }
    noyau uninstall --yes --purge
    sleep 2
    test ! -e \"\$HOME/.noyau\" && test ! -e \"\$HOME/.local/bin/noyau\" && echo E2E_UNINSTALL=ok
    ! curl -fsSk -o /dev/null https://127.0.0.1:4242/version.json 2>/dev/null && ! curl -fsS -o /dev/null http://127.0.0.1:4242/version.json 2>/dev/null && echo E2E_STOPPED=ok
  " > "$log" 2>&1
  code=$?
  set -e
  [ "${NOYAU_E2E_KEEP_IMAGES:-0}" = 1 ] || [ "$pulled" = 0 ] || docker rmi -f "$image" >/dev/null 2>&1 || true
  seconds="$(grep -o 'E2E_SECONDS=[0-9]*' "$log" | cut -d= -f2 || true)"
  checks="$(grep -o 'E2E_[A-Z]*=ok' "$log" | sed 's/=ok//;s/E2E_//' | tr '\n' ' ' || true)"
  # Le code d'installation (clé du serveur jetable) n'est jamais recopié dans le résumé.
  grep -vi "code d'installation\|^ *[A-Za-z0-9_-]\{24,\} *$" "$log" | tail -25 | sed 's/^/  /'
  for need in VERSION DOCTOR UNINSTALL STOPPED; do case " $checks " in *" $need "*) ;; *) [ "$code" = 0 ] && code="sans-$need" ;; esac; done
  printf '%-28s %s  %ss  %s\n' "$image" "$([ "$code" = 0 ] && echo OK || echo "ÉCHEC($code)")" "${seconds:-?}" "$checks" | tee -a "$RESULTS"
done

if [ "${NOYAU_E2E_EXTRA:-1}" = 1 ]; then
  if [ "${NOYAU_E2E_COMPOSE:-1}" = 1 ]; then
  echo "=== docker compose up -d (depuis l'export) ==="
  start=$(date +%s); ok=0
  # Ports décalés : la machine de test peut déjà faire tourner Noyau sur 4242.
  export NOYAU_PORT=14242 NOYAU_HTTPS_PORT=14243 NOYAU_BIND=127.0.0.1
  (cd "$WORK/export" && sed -i "s/container_name: noyau$/container_name: $COMPOSE/" docker-compose.yml && COMPOSE_PROJECT_NAME="$COMPOSE" docker compose up -d --build) > "$LOGS/compose.log" 2>&1 || true
  for _ in $(seq 1 90); do
    curl -fsSk https://127.0.0.1:14242/version.json 2>/dev/null | grep -q '"version"' && { ok=1; break; }
    curl -fsS http://127.0.0.1:14242/version.json 2>/dev/null | grep -q '"version"' && { ok=1; break; }
    sleep 2
  done
  doctor=""
  if [ $ok = 1 ]; then
    out=$(docker exec "$COMPOSE" node /app/apps/server/bin/noyau.mjs doctor --data /data 2>&1 || true); printf '%s\n' "$out" >> "$LOGS/compose.log"
    # Même critère que les distributions : serveur vu, aucun ✗ hormis l'absence de moteur connecté.
    printf '%s\n' "$out" | grep -q '✓ Serveur' && ! printf '%s\n' "$out" | grep '✗' | grep -qv 'moteur' && doctor="DOCTOR"
  fi
  (cd "$WORK/export" && COMPOSE_PROJECT_NAME="$COMPOSE" docker compose down -v --rmi local) >> "$LOGS/compose.log" 2>&1 || true
  tail -8 "$LOGS/compose.log" | sed 's/^/  /'
  printf '%-28s %s  %ss  %s\n' "docker compose" "$([ $ok = 1 ] && echo OK || echo ÉCHEC)" "$(( $(date +%s) - start ))" "VERSION $doctor" | tee -a "$RESULTS"
  fi

  echo "=== npx (git+http, comme npx github:getnoyau/noyau) ==="
  set +e
  docker run --rm --memory 4g --network "$NET" -e NOYAU_E2E_BASE="$BASE" node:22-bookworm bash -c "
    set -e
    start=\$(date +%s)
    # Prérequis annoncés pour npx : Node 20+, git et tmux.
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tmux >/dev/null
    (npx --yes git+$BASE/noyau.git start --port 4242 > /tmp/npx.log 2>&1 &)
    for i in \$(seq 1 300); do curl -fsSk https://127.0.0.1:4242/version.json 2>/dev/null | grep -q '\"version\"' && break; curl -fsS http://127.0.0.1:4242/version.json 2>/dev/null | grep -q '\"version\"' && break; sleep 2; done
    echo \"E2E_SECONDS=\$(( \$(date +%s) - start ))\"
    curl -fsSk https://127.0.0.1:4242/version.json 2>/dev/null || curl -fsS http://127.0.0.1:4242/version.json || { echo '--- npx ---'; tail -40 /tmp/npx.log; exit 1; }
    echo; echo E2E_VERSION=ok
    test -s \"\$HOME/.noyau/data/instance-id\" && echo E2E_DATA=ok
    curl -fsSk https://127.0.0.1:4242/ 2>/dev/null | grep -qi '<div id=\"root\"' && echo E2E_UI=ok || { echo 'interface absente'; true; }
  " > "$LOGS/npx.log" 2>&1
  code=$?
  set -e
  grep -vi "code d'installation\|^ *[A-Za-z0-9_-]\{24,\} *$" "$LOGS/npx.log" | tail -12 | sed 's/^/  /'
  checks="$(grep -o 'E2E_[A-Z]*=ok' "$LOGS/npx.log" | sed 's/=ok//;s/E2E_//' | tr '\n' ' ' || true)"
  for need in UI DATA; do case " $checks " in *" $need "*) ;; *) [ "$code" = 0 ] && code="sans-$need" ;; esac; done
  seconds="$(grep -o 'E2E_SECONDS=[0-9]*' "$LOGS/npx.log" | cut -d= -f2 || true)"
  printf '%-28s %s  %ss  %s\n' "npx" "$([ "$code" = 0 ] && echo OK || echo "ÉCHEC($code)")" "${seconds:-?}" "$checks" | tee -a "$RESULTS"
fi

echo
echo "Résultats :"
cat "$RESULTS"
! grep -q "ÉCHEC" "$RESULTS"
