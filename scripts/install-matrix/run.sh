#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Banc d'installation : rejoue chaque façon d'installer Noyau annoncée (site, docs) sur des machines vierges, avec les
# commandes publiques à l'identique, contre un faux GitHub local qui sert l'export public du commit courant (HEAD).
#   scripts/install-matrix/run.sh                     # toute la matrice (≈ 1 h 30, une machine à la fois)
#   scripts/install-matrix/run.sh ubuntu24 docker     # scénarios choisis (préfixes des noms, voir SCENARIOS)
#   scripts/install-matrix/run.sh --list
#   NOYAU_MATRIX_LOGS=dossier …                       # garde journaux et résultats
# Parcours de chaque distribution (flow.sh) : commande unique → Noyau répond → premier compte → noyau update → désinstallation.
# Rien n'est poussé ni publié : l'export reste local, le faux GitHub ne sert que le réseau Docker du banc.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

# nom | image | init (systemd : vrai systemd et session utilisateur, comme un poste ; plain : conteneur sans systemd)
#     | utilisateur (sudo : compte avec sudo ; root ; nosudo : sans sudo ni prérequis ; nosudo-ready : sans sudo, prérequis là)
#     | réseau (fast | slow) | mise à jour (1/0) | attendu (ok | refus)
SCENARIOS=(
  "ubuntu24-poste|ubuntu:24.04|systemd|sudo|fast|1|ok"
  "ubuntu22-poste|ubuntu:22.04|systemd|sudo|fast|1|ok"
  "debian12-poste|debian:12|systemd|sudo|fast|1|ok"
  "fedora-poste|fedora:43|systemd|sudo|fast|1|ok"
  "arch-root|archlinux:latest|plain|root|fast|1|ok"
  "opensuse-root|opensuse/tumbleweed:latest|plain|root|fast|0|ok"
  "debian12-lent|debian:12|plain|root|slow|0|ok"
  "ubuntu24-sans-sudo|ubuntu:24.04|plain|nosudo|fast|0|refus"
  "ubuntu24-sans-sudo-pret|ubuntu:24.04|plain|nosudo-ready|fast|1|ok"
  "docker"
  "compose"
  "npx"
)
if [ "${1:-}" = --list ]; then printf '%s\n' "${SCENARIOS[@]}" | cut -d'|' -f1; exit 0; fi

# bash lit le script au fil de l'eau : on tourne sur une copie, pour qu'une modification pendant l'essai n'exécute rien de travers.
if [ -z "${NOYAU_MATRIX_HERE:-}" ]; then
  copy="$(mktemp "${TMPDIR:-/tmp}/noyau-matrix.XXXXXX")"; cp "$0" "$copy"
  set +e; NOYAU_MATRIX_HERE="$HERE" bash "$copy" "$@"; code=$?; rm -f "$copy"; exit $code
fi
HERE="$NOYAU_MATRIX_HERE"; ROOT="$(cd "$HERE/../.." && pwd)"

selected=()
for scenario in "${SCENARIOS[@]}"; do
  name="${scenario%%|*}"
  if [ $# -eq 0 ]; then selected+=("$scenario"); continue; fi
  for want in "$@"; do case "$name" in "$want"*) selected+=("$scenario"); break ;; esac; done
done
[ ${#selected[@]} -gt 0 ] || { echo "Aucun scénario ne correspond à : $*" >&2; exit 2; }

ID="m$$"
NET="noyau-matrix-$ID" GH="noyau-matrix-gh-$ID"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/noyau-matrix.XXXXXX")"
LOGS="${NOYAU_MATRIX_LOGS:-$WORK/logs}"
mkdir -p "$LOGS"
RESULTS="$LOGS/results.txt"
: > "$RESULTS"
RUNNING=""
cleanup() {
  [ -z "$RUNNING" ] || docker rm -f "$RUNNING" >/dev/null 2>&1 || true
  docker rm -f "$GH" >/dev/null 2>&1 || true
  [ ! -d "$WORK/compose" ] || (cd "$WORK/compose" && COMPOSE_PROJECT_NAME="noyau-matrix-$ID" docker compose down -v --rmi all >/dev/null 2>&1 || true)
  docker rm -f "noyau-matrix-registry-$ID" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm -f "noyau-matrix-docker:$ID" >/dev/null 2>&1 || true
  docker volume rm -f "noyau-matrix-data-$ID" "noyau-matrix-home-$ID" >/dev/null 2>&1 || true
  # Dossiers créés par les conteneurs (root) : supprimés par un conteneur.
  docker run --rm -v "$WORK:/w" debian:12 sh -c 'rm -rf /w/clone /w/srv' >/dev/null 2>&1 || true
  rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup EXIT

echo "=== Export public de HEAD, deux versions (installée, puis mise à jour) ==="
[ -z "$(git -C "$ROOT" status --porcelain -- scripts apps/server apps/runner apps/web packages package.json Dockerfile docker-compose.yml)" ] || echo "Attention : modifications non commitées ignorées (le banc installe HEAD)." >&2
node "$ROOT/scripts/publish-public.mjs" --out "$WORK/export" --fresh | sed '/^Exclus/d'
export GIT_AUTHOR_NAME=noyau GIT_AUTHOR_EMAIL=noyau@example.invalid GIT_COMMITTER_NAME=noyau GIT_COMMITTER_EMAIL=noyau@example.invalid
# Throwaway release key: install.sh and the in-app update only accept signed tags, and the real key never leaves the founder's machine.
ssh-keygen -q -t ed25519 -N "" -C noyau-banc -f "$WORK/release-key"
SIGNER="noyau-release namespaces=\"git,file,noyau-runner\" $(cut -d' ' -f1,2 "$WORK/release-key.pub")"
printf '%s\n' "$SIGNER" > "$WORK/export/release-keys/allowed_signers"
node -e "
  const fs = require('fs'), file = process.argv[1], text = fs.readFileSync(file, 'utf8');
  const next = text.replace(/^RELEASE_SIGNER=.*\$/m, () => 'RELEASE_SIGNER=\'' + process.argv[2] + '\'');
  if (next === text) { console.error('RELEASE_SIGNER introuvable dans install.sh'); process.exit(1); }
  fs.writeFileSync(file, next);" "$WORK/export/scripts/install.sh" "$SIGNER"
sign_tag() { git -C "$WORK/export" -c gpg.format=ssh -c user.signingkey="$WORK/release-key" tag -s -m "$1" "$1"; }
git -C "$WORK/export" add -A
git -C "$WORK/export" commit -qm "Noyau (export public)"
git -C "$WORK/export" branch -M main
CURRENT="$(node -p "require('$WORK/export/package.json').version")"
NEXT="$(node -p "const [a,b,c]='$CURRENT'.split('.').map(Number); [a,b,c+1].join('.')")"
sign_tag "v$CURRENT"
# Release suivante : même code, version relevée, étiquette hors de main (comme une release publiée après l'installation).
git -C "$WORK/export" checkout -q --detach
node -e "
  const fs = require('fs');
  for (const file of ['package.json', 'package-lock.json']) {
    const path = '$WORK/export/' + file, data = JSON.parse(fs.readFileSync(path, 'utf8'));
    data.version = '$NEXT'; if (data.packages?.['']) data.packages[''].version = '$NEXT';
    fs.writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
  }"
git -C "$WORK/export" commit -qam "Noyau $NEXT"
sign_tag "v$NEXT"
git -C "$WORK/export" checkout -q main
mkdir -p "$WORK/srv"
git clone -q --mirror "$WORK/export" "$WORK/srv/noyau.git"
git -C "$WORK/srv/noyau.git" remote remove origin
# The installer takes the latest signed tag: the next release stays hidden until a scenario reaches its update step.
NEXT_REF=refs/release-next
git -C "$WORK/srv/noyau.git" update-ref "$NEXT_REF" "refs/tags/v$NEXT"
git -C "$WORK/srv/noyau.git" update-ref -d "refs/tags/v$NEXT"
publish_next() { git -C "$WORK/srv/noyau.git" update-ref "refs/tags/v$NEXT" "$NEXT_REF"; }
unpublish_next() { git -C "$WORK/srv/noyau.git" update-ref -d "refs/tags/v$NEXT" 2>/dev/null || true; }
chmod -R a+rX "$WORK/srv"
echo "Version installée : $CURRENT, release suivante : v$NEXT"

echo "=== Autorité locale et faux GitHub ==="
mkdir -p "$WORK/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Noyau banc CA" -keyout "$WORK/tls/ca.key" -out "$WORK/tls/ca.pem" -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=github.com" -keyout "$WORK/tls/key.pem" -out "$WORK/tls/req.csr" 2>/dev/null
printf 'subjectAltName=DNS:github.com,DNS:raw.githubusercontent.com,DNS:codeload.github.com,DNS:api.github.com\nextendedKeyUsage=serverAuth\n' > "$WORK/tls/ext.cnf"
openssl x509 -req -in "$WORK/tls/req.csr" -CA "$WORK/tls/ca.pem" -CAkey "$WORK/tls/ca.key" -CAcreateserial -days 2 -extfile "$WORK/tls/ext.cnf" -out "$WORK/tls/cert.pem" 2>/dev/null
chmod a+r "$WORK/tls/"*.pem
cp "$HERE/flow.sh" "$WORK/flow.sh"; chmod a+rx "$WORK/flow.sh"
docker network create "$NET" >/dev/null
docker run -d --name "$GH" --network "$NET" \
  --network-alias github.com --network-alias raw.githubusercontent.com --network-alias codeload.github.com --network-alias api.github.com \
  -v "$WORK/srv:/srv:ro" -v "$HERE/fake-github.mjs:/fake-github.mjs:ro" -v "$WORK/tls:/tls:ro" \
  node:22-bookworm sh -c 'git config --global --add safe.directory "*" && exec node /fake-github.mjs /srv /tls/cert.pem /tls/key.pem' >/dev/null
for _ in $(seq 1 30); do docker exec "$GH" curl -fsSk -o /dev/null https://127.0.0.1/getnoyau/noyau/info/refs?service=git-upload-pack -H 'host: github.com' 2>/dev/null && break; sleep 1; done

record() { # record <nom> <code> <secondes> <contrôles obtenus> <contrôles attendus…>
  local name="$1" code="$2" seconds="$3" checks="$4"; shift 4
  local missing=""
  for need in "$@"; do case " $checks " in *" $need "*) ;; *) missing="$missing $need" ;; esac; done
  [ -z "$missing" ] && [ "$code" = 0 ] && verdict=OK || verdict="ÉCHEC${missing:+ (manque :$missing)}"
  printf '%-26s %-8s %5ss  %s\n' "$name" "${verdict%% *}" "$seconds" "$checks${missing:+ | manque :$missing}" | tee -a "$RESULTS"
}
summary() { # Journal sans le code d'installation ni de jeton.
  grep -vi "code d'installation\|^ *[A-Za-z0-9_-]\{24,\} *$\|setup-code=" "$1" | tail -"${2:-30}" | sed 's/^/  /'
}
checks_of() { grep -o 'E2E_[A-Z_]*=ok' "$1" | sed 's/=ok//;s/E2E_//' | sort -u | tr '\n' ' ' || true; }

# Préparation d'une machine vierge : curl (prérequis de la commande), l'autorité du banc, et le compte choisi.
prep_script() { # prep_script <famille> <utilisateur> <réseau>
  local family="$1" user="$2" net="$3" pkgs="curl ca-certificates" extra=""
  [ "$net" = slow ] && extra=" iproute2"
  [ "$user" = nosudo-ready ] && extra="$extra git tmux openssl make g++ python3"
  case "$family" in
    apt) echo "export DEBIAN_FRONTEND=noninteractive; command -v curl >/dev/null && [ -z '$extra' ] || { apt-get update -qq && apt-get install -y -qq $pkgs$extra >/dev/null; }
              cp /tls/ca.pem /usr/local/share/ca-certificates/noyau-banc.crt && update-ca-certificates >/dev/null" ;;
    dnf) echo "rpm -q curl >/dev/null || dnf install -y -q curl ca-certificates >/dev/null
              cp /tls/ca.pem /etc/pki/ca-trust/source/anchors/noyau-banc.pem && update-ca-trust" ;;
    pacman) echo "command -v curl >/dev/null || pacman -Sy --noconfirm --needed curl >/dev/null
              trust anchor --store /tls/ca.pem" ;;
    zypper) echo "command -v curl >/dev/null || zypper -n -q in curl >/dev/null
              cp /tls/ca.pem /etc/pki/trust/anchors/noyau-banc.pem && update-ca-certificates" ;;
  esac
  # Node (npm, noyau update, npx) a son propre magasin : l'autorité du banc lui est donnée pour toutes les sessions.
  echo "cp /tls/ca.pem /etc/noyau-banc-ca.pem && echo 'export NODE_EXTRA_CA_CERTS=/etc/noyau-banc-ca.pem' > /etc/profile.d/noyau-banc.sh"
  echo "mkdir -p /etc/environment.d 2>/dev/null; echo 'NODE_EXTRA_CA_CERTS=/etc/noyau-banc-ca.pem' >> /etc/environment"
  case "$user" in
    sudo) echo "id alice >/dev/null 2>&1 || useradd -m -s /bin/bash alice; mkdir -p /etc/sudoers.d; echo 'alice ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/alice; chmod 440 /etc/sudoers.d/alice" ;;
    nosudo|nosudo-ready) echo "useradd -m -s /bin/bash alice" ;;
  esac
  # Réseau lent et instable : 250 ms ± 80, 1 % de pertes, 4 Mbit/s en sortie (accusés de réception retardés aussi).
  [ "$net" = slow ] && echo "tc qdisc add dev eth0 root netem delay 250ms 80ms loss 1% rate 4mbit"
  true
}
family_of() { case "$1" in ubuntu*|debian*) echo apt ;; fedora*) echo dnf ;; archlinux*) echo pacman ;; opensuse*) echo zypper ;; esac; }

# Image « poste » : la distribution avec systemd comme init et une vraie session utilisateur (pam_systemd), sudo, curl.
systemd_image() { # systemd_image <image> -> nom de l'image construite
  local image="$1" family tag="noyau-matrix-sd-$ID-$(echo "$1" | tr ':/' '--')"
  family="$(family_of "$image")"
  local install
  case "$family" in
    apt) install="apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv dbus dbus-user-session libpam-systemd sudo curl ca-certificates procps >/dev/null && rm -rf /var/lib/apt/lists/*" ;;
    dnf) install="dnf install -y -q systemd systemd-pam sudo curl ca-certificates procps-ng shadow-utils util-linux >/dev/null && dnf clean all" ;;
    pacman) install="pacman -Syu --noconfirm --needed systemd sudo curl >/dev/null && pacman -Scc --noconfirm >/dev/null" ;;
  esac
  printf 'FROM %s\nRUN %s\nSTOPSIGNAL SIGRTMIN+3\nCMD ["/sbin/init"]\n' "$image" "$install" | docker build -q -t "$tag" - >/dev/null
  echo "$tag"
}

run_distro() {
  IFS='|' read -r name image init user net update expect <<< "$1"
  echo "=== $name ($image, $init, utilisateur $user, réseau $net) ==="
  local family log="$LOGS/$name.log" container="noyau-matrix-$name-$ID" code=0 built=""
  family="$(family_of "$image")"
  local caps=() run_image="$image"
  [ "$net" = slow ] && caps+=(--cap-add NET_ADMIN)
  if [ "$init" = systemd ]; then
    run_image="$(systemd_image "$image")"; built="$run_image"
    # Conteneur privilégié dans son propre espace de cgroups : systemd y tourne sans toucher à ceux de l'hôte.
    docker run -d --name "$container" --hostname "$name" --network "$NET" --memory 4g --privileged --cgroupns=private \
      --tmpfs /run --tmpfs /run/lock -v "$WORK/tls/ca.pem:/tls/ca.pem:ro" -v "$WORK/flow.sh:/flow.sh:ro" "$run_image" >/dev/null
    for _ in $(seq 1 30); do docker exec "$container" systemctl is-system-running 2>/dev/null | grep -Eq 'running|degraded' && break; sleep 1; done
  else
    docker run -d --name "$container" --hostname "$name" --network "$NET" --memory 4g "${caps[@]+"${caps[@]}"}" \
      -v "$WORK/tls/ca.pem:/tls/ca.pem:ro" -v "$WORK/flow.sh:/flow.sh:ro" "$image" sleep infinity >/dev/null
  fi
  RUNNING="$container"
  set +e
  {
    docker exec "$container" bash -c "set -e; $(prep_script "$family" "$user" "$net")"
    local service=aucun; [ "$init" = systemd ] && service=systemd
    local envs="FLOW_EXPECT=$expect FLOW_UPDATE=$update FLOW_SERVICE=$service"
    unpublish_next
    if [ "$user" = root ]; then docker exec -e HOME=/root -e SHELL=/bin/bash "$container" bash -lc "$envs bash /flow.sh" &
    else docker exec "$container" su -l alice -c "$envs bash /flow.sh" & fi
    local flow=$!
    # flow.sh waits at its update step: the release is published only then, as it would be after a real install.
    while kill -0 "$flow" 2>/dev/null; do
      if docker exec "$container" test -e /tmp/flow-update-ready 2>/dev/null; then publish_next; docker exec "$container" touch /tmp/flow-update-go; break; fi
      sleep 2
    done
    wait "$flow"
    unpublish_next
  } > "$log" 2>&1
  code=$?
  set -e
  docker rm -f "$container" >/dev/null 2>&1; RUNNING=""
  [ -z "$built" ] || docker image rm -f "$built" >/dev/null 2>&1 || true
  summary "$log" 25
  local need
  if [ "$expect" = refus ]; then need=(REFUS_CLAIR RIEN_INSTALLE)
  else
    need=(INSTALL PATH REPOND COMPTE DOCTOR DESINSTALLE DONNEES_GARDEES ARRETE)
    [ "$init" = systemd ] && need+=(SERVICE LINGER SERVICE_RETIRE REINSTALLE_PORT REINSTALLE_GARDE_PORT REINSTALLE_APRES_DESINSTALLATION)
    [ "$update" = 1 ] && need+=(MISE_A_JOUR)
  fi
  record "$name" "$code" "$(grep -o 'E2E_SECONDS=[0-9]*' "$log" | head -1 | cut -d= -f2 || echo '?')" "$(checks_of "$log")" "${need[@]}"
}

# Image du dépôt, comme dans la doc : docker build puis docker run avec les volumes, premier compte via le code des journaux.
run_docker() {
  echo "=== docker (build + run de l'export) ==="
  local log="$LOGS/docker.log" start=$(date +%s) id port code=0
  {
    set -e
    docker build -q -t "noyau-matrix-docker:$ID" "$WORK/export"
    id=$(docker run -d --network "$NET" -p 127.0.0.1:5346:4242 -v "noyau-matrix-data-$ID:/data" -v "noyau-matrix-home-$ID:/home/noyau" "noyau-matrix-docker:$ID")
    RUNNING="$id"
    port=$(docker port "$id" 4242/tcp | head -1 | sed 's/.*://')
    for _ in $(seq 1 60); do curl -fsSk "https://127.0.0.1:$port/version.json" 2>/dev/null | grep -q version && break; curl -fsS "http://127.0.0.1:$port/version.json" 2>/dev/null | grep -q version && break; sleep 1; done
    curl -fsSk "https://127.0.0.1:$port/version.json" && echo && echo E2E_REPOND=ok
    # La commande de la doc (docker exec noyau cat /data/setup-code), sur ce conteneur.
    code_setup="$(docker exec "$id" cat /data/setup-code)"
    jar="$(mktemp)"
    curl -sSk -c "$jar" -H 'content-type: application/json' -H "origin: https://127.0.0.1:$port" -d "{\"code\":\"$code_setup\",\"name\":\"Alice\",\"password\":\"banc-$RANDOM$RANDOM-docker\"}" "https://127.0.0.1:$port/api/setup" | grep -q '"profile"' && echo E2E_COMPTE=ok
    rm -f "$jar"
    doctor="$(docker exec "$id" node /app/apps/server/bin/noyau.mjs doctor --data /data 2>&1)"; printf '%s\n' "$doctor"
    printf '%s\n' "$doctor" | grep -qE '✓ (Server|Serveur)' && echo E2E_DOCTOR=ok
    # Ce que l'interface propose pour mettre à jour une installation Docker.
    docker exec "$id" node -e "import('/app/apps/server/release-update.js').then(async (m) => console.log('commande de mise à jour affichée :', (await m.installKind({ appDir: '/app', repo: 'getnoyau/noyau' })).command))"
    docker stop "$id" >/dev/null && docker rm "$id" >/dev/null; RUNNING=""
    # Les données survivent à un nouveau conteneur (volumes) : le compte existe toujours.
    id=$(docker run -d -p 127.0.0.1:5346:4242 -v "noyau-matrix-data-$ID:/data" -v "noyau-matrix-home-$ID:/home/noyau" "noyau-matrix-docker:$ID"); RUNNING="$id"
    port=$(docker port "$id" 4242/tcp | head -1 | sed 's/.*://')
    for _ in $(seq 1 60); do curl -fsSk "https://127.0.0.1:$port/api/auth/profiles" 2>/dev/null | grep -q '"setupNeeded":false' && { echo E2E_VOLUMES=ok; break; }; sleep 1; done
    docker rm -f "$id" >/dev/null; RUNNING=""
  } > "$log" 2>&1 || code=$?
  docker volume rm -f "noyau-matrix-data-$ID" "noyau-matrix-home-$ID" >/dev/null 2>&1 || true
  docker image rm -f "noyau-matrix-docker:$ID" >/dev/null 2>&1 || true
  summary "$log" 15
  record docker "$code" "$(( $(date +%s) - start ))" "$(checks_of "$log")" REPOND COMPTE DOCTOR VOLUMES
}

# docker compose as on the Download page: compose.yml alone, up -d, setup code in the logs; then the update command it displays.
# A local registry stands in for ghcr.io: the release image is pushed there, then the next release under the same tag.
run_compose() {
  echo "=== docker compose (compose.yml, up -d, update) ==="
  local log="$LOGS/compose.log" start=$(date +%s) code=0
  local reg="127.0.0.1:5399" image="127.0.0.1:5399/noyau-matrix:latest"
  export COMPOSE_PROJECT_NAME="noyau-matrix-$ID" NOYAU_PORT=5341 NOYAU_HTTPS_PORT=5342 NOYAU_BIND=127.0.0.1 NOYAU_IMAGE="$image"
  {
    set -e
    docker rm -f "noyau-matrix-registry-$ID" >/dev/null 2>&1 || true
    docker run -d --name "noyau-matrix-registry-$ID" -p "$reg:5000" registry:2 >/dev/null
    git clone -q "$WORK/srv/noyau.git" "$WORK/clone"
    docker build -q -t "$image" "$WORK/clone" >/dev/null && docker push -q "$image" >/dev/null && docker rmi "$image" >/dev/null
    mkdir -p "$WORK/compose" && cp "$WORK/clone/docker-compose.yml" "$WORK/compose/compose.yml" && cd "$WORK/compose"
    # Container name moved aside: the bench machine may run its own Noyau.
    printf 'services:\n  noyau:\n    container_name: noyau-matrix-%s\n' "$ID" > compose.override.yml
    docker compose up -d 2>&1 | tail -3   # the Download page command
    for _ in $(seq 1 90); do curl -fsSk https://127.0.0.1:5341/version.json 2>/dev/null | grep -q version && break; sleep 2; done
    v1=$(curl -fsSk https://127.0.0.1:5341/version.json | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p'); echo "version : $v1"
    [ "$v1" = "$CURRENT" ] && echo E2E_REPOND=ok
    code_setup="$(docker compose logs noyau 2>&1 | grep -iEA2 "setup code|code d'installation" | grep -Eo '[0-9a-f]{32}' | head -1)"
    [ -n "$code_setup" ] && echo E2E_CODE_JOURNAUX=ok
    curl -sSk -H 'content-type: application/json' -H 'origin: https://127.0.0.1:5341' -d "{\"code\":\"$code_setup\",\"name\":\"Alice\",\"password\":\"banc-$RANDOM$RANDOM-compose\"}" https://127.0.0.1:5341/api/setup | grep -q '"profile"' && echo E2E_COMPTE=ok
    # New release published: the displayed update command must bring it.
    # A plain clone fetches heads and tags only: name the hidden ref explicitly.
    git -C "$WORK/clone" fetch -q origin "$NEXT_REF" && git -C "$WORK/clone" checkout -q FETCH_HEAD
    docker build -q -t "$image" "$WORK/clone" >/dev/null && docker push -q "$image" >/dev/null && docker rmi "$image" >/dev/null
    upd="$(docker compose exec -T noyau node -e "import('/app/apps/server/release-update.js').then(async (m) => console.log((await m.installKind({ appDir: '/app', repo: 'getnoyau/noyau' })).command))")"
    echo "commande de mise à jour affichée : $upd"
    sh -c "$upd" 2>&1 | tail -5
    for _ in $(seq 1 120); do curl -fsSk https://127.0.0.1:5341/version.json 2>/dev/null | grep -q "\"$NEXT\"" && break; sleep 2; done
    curl -fsSk https://127.0.0.1:5341/version.json | grep -q "\"$NEXT\"" && echo E2E_MISE_A_JOUR=ok
    curl -fsSk https://127.0.0.1:5341/api/auth/profiles | grep -q '"setupNeeded":false' && echo E2E_DONNEES_GARDEES=ok
    docker compose down -v --rmi all 2>&1 | tail -1
    ! curl -fsSk -o /dev/null https://127.0.0.1:5341/version.json 2>/dev/null && echo E2E_ARRETE=ok
  } > "$log" 2>&1 || code=$?
  git -C "$WORK/srv/noyau.git" update-ref refs/heads/main "v$CURRENT^{commit}" 2>/dev/null || true
  cd "$ROOT"
  docker rm -f "noyau-matrix-registry-$ID" >/dev/null 2>&1 || true
  summary "$log" 15
  record compose "$code" "$(( $(date +%s) - start ))" "$(checks_of "$log")" REPOND CODE_JOURNAUX COMPTE MISE_A_JOUR DONNEES_GARDEES ARRETE
}

# npx : la commande publique telle qu'affichée, puis, une release publiée plus tard, la commande de mise à jour que Noyau affiche.
run_npx() {
  echo "=== npx (commande publique) ==="
  local log="$LOGS/npx.log" container="noyau-matrix-npx-$ID" code=0 start=$(date +%s)
  docker run -d --name "$container" --network "$NET" --memory 4g -v "$WORK/tls/ca.pem:/tls/ca.pem:ro" -e NODE_EXTRA_CA_CERTS=/tls/ca.pem node:22-bookworm sleep infinity >/dev/null
  RUNNING="$container"
  cat > "$WORK/npx-1.sh" <<'FLOW'
set -u
cp /tls/ca.pem /usr/local/share/ca-certificates/noyau-banc.crt && update-ca-certificates >/dev/null
apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tmux >/dev/null
echo "+ npx github:getnoyau/noyau start"
(npx --yes github:getnoyau/noyau start > /tmp/npx.log 2>&1 &)
for _ in $(seq 1 300); do curl -fsSk https://127.0.0.1:4242/version.json 2>/dev/null | grep -q '"version"' && break; sleep 2; done
curl -fsSk https://127.0.0.1:4242/version.json | grep -q "\"$CURRENT\"" && echo E2E_REPOND=ok || tail -30 /tmp/npx.log
code=$(cat ~/.noyau/data/setup-code 2>/dev/null)
curl -sSk -H 'content-type: application/json' -H 'origin: https://127.0.0.1:4242' -d "{\"code\":\"$code\",\"name\":\"Alice\",\"password\":\"banc-$RANDOM$RANDOM-npx\"}" https://127.0.0.1:4242/api/setup | grep -q '"profile"' && echo E2E_COMPTE=ok
curl -fsSk https://127.0.0.1:4242/ | grep -qi 'id="root"' && echo E2E_UI=ok
app=$(dirname "$(dirname "$(readlink -f "$(ls -d ~/.npm/_npx/*/node_modules/noyau/bin/noyau.mjs | head -1)")")")
(cd "$app" && node -e "import('./apps/server/release-update.js').then(async (m) => console.log((await m.installKind({ appDir: process.cwd(), repo: 'getnoyau/noyau' })).command))") > /tmp/npx-update-cmd
echo "commande de mise à jour affichée : $(cat /tmp/npx-update-cmd)"
FLOW
  cat > "$WORK/npx-2.sh" <<'FLOW'
set -u
pkill -f "noyau.mjs start" || pkill -f "noyau start" || true; sleep 2
(sh -c "$(cat /tmp/npx-update-cmd)" > /tmp/npx2.log 2>&1 &)
for _ in $(seq 1 300); do curl -fsSk https://127.0.0.1:4242/version.json 2>/dev/null | grep -q "\"$NEXT\"" && break; sleep 2; done
curl -fsSk https://127.0.0.1:4242/version.json | grep -q "\"$NEXT\"" && echo E2E_MISE_A_JOUR=ok || { echo "--- mise à jour npx ---"; tail -20 /tmp/npx2.log; curl -fsSk https://127.0.0.1:4242/version.json; }
curl -fsSk https://127.0.0.1:4242/api/auth/profiles | grep -q '"setupNeeded":false' && echo E2E_DONNEES_GARDEES=ok
FLOW
  docker cp "$WORK/npx-1.sh" "$container:/npx-1.sh" >/dev/null
  docker cp "$WORK/npx-2.sh" "$container:/npx-2.sh" >/dev/null
  set +e
  docker exec -e CURRENT="$CURRENT" "$container" bash /npx-1.sh > "$log" 2>&1 || code=$?
  # Nouvelle release : main avance (comme un push sur GitHub), puis la commande affichée par Noyau doit l'amener.
  git -C "$WORK/srv/noyau.git" update-ref refs/heads/main "$NEXT_REF^{commit}"
  docker exec -e NEXT="$NEXT" "$container" bash /npx-2.sh >> "$log" 2>&1 || code=$?
  git -C "$WORK/srv/noyau.git" update-ref refs/heads/main "v$CURRENT^{commit}"
  set -e
  docker rm -f "$container" >/dev/null 2>&1; RUNNING=""
  summary "$log" 15
  record npx "$code" "$(( $(date +%s) - start ))" "$(checks_of "$log")" REPOND COMPTE UI MISE_A_JOUR DONNEES_GARDEES
}

for scenario in "${selected[@]}"; do
  case "${scenario%%|*}" in
    docker) run_docker ;;
    compose) run_compose ;;
    npx) run_npx ;;
    *) run_distro "$scenario" ;;
  esac
done

echo
echo "Résultats (journaux : $LOGS) :"
cat "$RESULTS"
! grep -q "ÉCHEC" "$RESULTS"
