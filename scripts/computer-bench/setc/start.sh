#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# A scratch X11 desktop for the computer-goals evaluation (set C): Xvfb, jwm with a program menu (a start menu like any
# desktop's), a private session bus with AT-SPI and GNOME apps forced to X11, and an isolated Noyau server on it.
# Prints agent.env (what an agent needs to drive it) in $OUT. Stop with: kill the pid in $OUT/pid. Usage: start.sh <outdir>
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?outdir}"; mkdir -p "$out"
display="${DISPLAY_NUMBER:-80}"
jwm="${JWM:-$HOME/wm/x-jwm/usr/bin/jwm}"
Xvfb ":$display" -screen 0 1280x800x24 >/dev/null 2>&1 & echo $! > "$out/xvfb.pid"
sleep 1
export DISPLAY=":$display" GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb
mkdir -p "$out/home/Desktop" "$out/home/Pictures" "$out/home/Downloads"; cp -f "$here/wallpaper.png" "$out/home/Pictures/" 2>/dev/null
"$jwm" -f "$here/jwmrc" >/dev/null 2>&1 & echo $! > "$out/jwm.pid"
sleep 1
export SETC_OUT="$out"
dbus-run-session -- bash -c '/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 & sleep 1; exec node "$0"' "$here/server.mjs" > "$out/server.log" 2>&1 &
echo $! > "$out/pid"
for _ in $(seq 1 60); do [ -f "$out/agent.env" ] && break; sleep 1; done
cat "$out/agent.env" 2>/dev/null | sed 's/\(TOKEN=\).*/\1<hidden>/' ; echo "ready: $out/agent.env"
