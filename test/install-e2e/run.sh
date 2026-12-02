#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Preuve d'installation : la commande unique dans des conteneurs vierges, chronométrée.
#   test/install-e2e/run.sh                      # ubuntu:24.04 debian:12 fedora:41
#   test/install-e2e/run.sh debian:12            # une seule image
#   NOYAU_E2E_DOCKER=1 test/install-e2e/run.sh   # + image Docker du dépôt (docker build + run)
# Installe le commit courant (HEAD) depuis un clone nu, comme un vrai `curl … | sh` depuis GitHub.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGES=("$@")
[ ${#IMAGES[@]} -gt 0 ] || IMAGES=(ubuntu:24.04 debian:12 fedora:41)
WORK="$(mktemp -d "${TMPDIR:-/tmp}/noyau-e2e.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
# A fixed branch name: in CI a tag push checks out a detached HEAD, which `git clone --branch` cannot take.
REF=install-e2e
[ -z "$(git -C "$ROOT" status --porcelain -- scripts bin server src package.json)" ] || echo "Attention : modifications non commitées ignorées (le test installe HEAD)." >&2
git clone -q --bare --no-local "$ROOT" "$WORK/noyau.git"
git -C "$WORK/noyau.git" update-ref "refs/heads/$REF" "$(git -C "$ROOT" rev-parse HEAD)"
cp "$ROOT/scripts/install.sh" "$WORK/install.sh"
LOGS="${NOYAU_E2E_LOGS:-$WORK}"
mkdir -p "$LOGS"
RESULTS="$LOGS/results.txt"
: > "$RESULTS"

for image in "${IMAGES[@]}"; do
  echo "=== $image ==="
  # Seul prérequis du test : curl, présent sur toute machine de bureau (absent des images minimales).
  case "$image" in
    fedora*|rocky*|alma*) prep="command -v curl >/dev/null || dnf install -y -q curl" ;;
    *) prep="command -v curl >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl ca-certificates >/dev/null; }" ;;
  esac
  log="$LOGS/${image//[:\/]/-}.log"
  set +e
  docker run --rm --memory 4g \
    -v "$WORK/noyau.git:/mnt/noyau.git:ro" -v "$WORK/install.sh:/src/install.sh:ro" \
    -e HOME=/root -e SHELL=/bin/bash \
    "$image" bash -c "
      set -e
      $prep
      # Copie locale du clone nu : monté, il appartiendrait à l'utilisateur de l'hôte (« dubious ownership »).
      mkdir -p /src && cp -r /mnt/noyau.git /src/noyau.git
      start=\$(date +%s)
      # La commande unique, lue depuis un tube par sh, comme : curl -fsSL …/install.sh | sh
      cat /src/install.sh | NOYAU_INSTALL_URL=file:///src/install.sh sh -s -- --repo file:///src/noyau.git --ref '$REF' --no-open --no-engines
      echo \"E2E_SECONDS=\$(( \$(date +%s) - start ))\"
      export PATH=\"\$HOME/.local/bin:\$PATH\"
      . \"\$HOME/.nvm/nvm.sh\" 2>/dev/null || true
      profiles=\$(curl -fsSLk http://127.0.0.1:4242/api/auth/profiles 2>&1 || curl -fsSLk https://127.0.0.1:4242/api/auth/profiles 2>&1 || true)
      echo \"profils : \$(printf %s \"\$profiles\" | head -c 300)\"
      printf %s \"\$profiles\" | grep -Eq '\"setupNeeded\": ?true' && echo E2E_SETUP_NEEDED=ok
      curl -fsSk https://127.0.0.1:4242/api/auth/profiles >/dev/null && echo E2E_HTTPS=ok
      test -s \"\$HOME/.noyau/data/setup-code\" && echo E2E_SETUP_CODE=ok || true
      noyau version
      noyau doctor || true
      noyau qr >/dev/null && echo E2E_QR=ok
      noyau uninstall --yes --purge
      test ! -e \"\$HOME/.noyau/app\" && test ! -e \"\$HOME/.local/bin/noyau\" && echo E2E_UNINSTALL=ok
    " > "$log" 2>&1
  code=$?
  set -e
  seconds="$(grep -o 'E2E_SECONDS=[0-9]*' "$log" | cut -d= -f2 || true)"
  checks="$(grep -o 'E2E_[A-Z_]*=ok' "$log" | sed 's/=ok//;s/E2E_//' | tr '\n' ' ' || true)"
  # Le code d'installation (clé du serveur jetable) n'est jamais recopié dans le résumé.
  grep -vi "code d'installation\|^    [A-Za-z0-9_-]\{40,\}$" "$log" | tail -25 | sed 's/^/  /'
  for need in SETUP_NEEDED HTTPS QR UNINSTALL; do case " $checks " in *" $need "*) ;; *) [ $code = 0 ] && code="sans-$need" ;; esac; done
  printf '%-14s %s  %ss  %s\n' "$image" "$([ "$code" = 0 ] && echo OK || echo "ÉCHEC($code)")" "${seconds:-?}" "$checks" | tee -a "$RESULTS"
done

if [ "${NOYAU_E2E_DOCKER:-0}" = 1 ]; then
  echo "=== image Docker ==="
  start=$(date +%s)
  docker build -q -t noyau:e2e "$ROOT" >/dev/null
  built=$(( $(date +%s) - start ))
  id=$(docker run -d --rm -p 127.0.0.1::4242 noyau:e2e)
  port=$(docker port "$id" 4242/tcp | head -1 | sed 's/.*://')
  ok=0
  for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$port/api/auth/profiles" 2>/dev/null | grep -q setupNeeded && { ok=1; break; }; sleep 1; done
  up=$(( $(date +%s) - start - built ))
  docker stop "$id" >/dev/null
  printf '%-14s %s  build %ss, démarrage %ss\n' "docker" "$([ $ok = 1 ] && echo OK || echo ÉCHEC)" "$built" "$up" | tee -a "$RESULTS"
fi

echo
echo "Résultats :"
cat "$RESULTS"
! grep -q "ÉCHEC" "$RESULTS"
