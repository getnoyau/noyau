#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Runs as root inside the test machine at each start: installs what is missing, then puts the firewall back.
set -euo pipefail
NODE_VERSION=v22.23.5
NODE_SHA256=2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09
READY=/var/lib/noyau-tests-ready-2

if [ ! -e "$READY" ]; then
  # Temporary files go to the disk: in memory they would take the browsers' share.
  systemctl mask --now tmp.mount || true
  # What this machine is, and what it can take: read by the tests and by the gate.
  touch /etc/noyau-test-machine
  printf 'NOYAU_SUITES_WORKERS=8\nNOYAU_SUITES_PARTS=4\n' >> /etc/environment
  timedatectl set-timezone "$PARAM_Timezone"
  export DEBIAN_FRONTEND=noninteractive
  # Chrome and the Java compiler: without them, or without the dialog and window tools below, tests skip instead of failing.
  curl -fsSL https://dl.google.com/linux/linux_signing_key.pub -o /etc/apt/keyrings/google-chrome.asc
  echo "deb [arch=arm64 signed-by=/etc/apt/keyrings/google-chrome.asc] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list
  apt-get update -q
  apt-get install -qy --no-install-recommends build-essential git tmux zsh rsync curl ca-certificates jq zip unzip xz-utils gnupg python3 python3-gi \
    nftables bubblewrap google-chrome-stable openjdk-21-jdk-headless xvfb x11-utils zenity gcr gir1.2-gtk-3.0 gir1.2-atspi-2.0 gnome-keyring libsecret-1-0 at-spi2-core language-pack-en \
    fonts-liberation fonts-liberation-sans-narrow fonts-dejavu-core fonts-dejavu-mono fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-noto-mono \
    fonts-freefont-ttf fonts-inter fonts-jetbrains-mono fonts-ipafont-gothic fonts-tlwg-loma-otf fonts-unifont fonts-wqy-zenhei fonts-crosextra-caladea fonts-crosextra-carlito
  systemctl disable --now apt-daily.timer apt-daily-upgrade.timer unattended-upgrades 2>/dev/null || true
  # Off by default outside a desktop: Chrome would then show nothing to the screen reader under test.
  printf '[org.gnome.desktop.interface]\ntoolkit-accessibility=true\n' > /usr/share/glib-2.0/schemas/90_noyau-tests.gschema.override
  glib-compile-schemas /usr/share/glib-2.0/schemas
  # No sudo: this account runs the tests.
  id noyau >/dev/null 2>&1 || useradd --create-home --shell /bin/bash noyau
  loginctl enable-linger noyau
  # Browser tests run under this group, which the firewall keeps on the machine (e2e/helpers/offline.mjs).
  groupadd -f noyau-offline
  usermod -aG noyau-offline noyau
  install -d -m 700 -o noyau -g noyau /home/noyau/.ssh
  printf 'restrict,pty %s\n' "$PARAM_Key" > /home/noyau/.ssh/authorized_keys
  chown noyau: /home/noyau/.ssh/authorized_keys; chmod 600 /home/noyau/.ssh/authorized_keys
  archive=$(mktemp)
  curl -fsSL -o "$archive" "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-arm64.tar.xz"
  echo "$NODE_SHA256  $archive" | sha256sum -c --quiet
  install -d -o noyau -g noyau /home/noyau/ci-node
  tar -xJf "$archive" -C /home/noyau/ci-node --strip-components=1 --no-same-owner
  chown -R noyau: /home/noyau/ci-node; rm -f "$archive"
  # The system libraries of the browsers; the browsers themselves are installed by the runs.
  PATH="/home/noyau/ci-node/bin:$PATH" npx --yes playwright@1.65.1 install-deps chromium firefox webkit
  touch "$READY"
fi

dns=$(awk '/^nameserver/ && $2 != "127.0.0.53" {print $2; exit}' /run/systemd/resolve/resolv.conf)
cat > /etc/nftables.conf <<RULES
flush ruleset
table inet noyau_tests {
  chain output {
    type filter hook output priority 0; policy accept;
    oifname "lo" accept
    meta skgid $(getent group noyau-offline | cut -d: -f3) reject
    ct state established,related accept
    ip daddr ${dns} udp dport 53 accept
    ip daddr ${dns} tcp dport 53 accept
    udp sport 68 udp dport 67 accept
    ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4 } reject
    meta nfproto ipv6 reject
  }
}
RULES
systemctl enable nftables >/dev/null 2>&1
nft -f /etc/nftables.conf
