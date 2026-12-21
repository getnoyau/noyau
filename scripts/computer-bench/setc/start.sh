#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# A scratch X11 desktop for the computer-goals evaluation (set C): Xvfb, jwm with a program menu (a start menu like any
# desktop's), a PRIVATE session bus, a throwaway HOME and no audio server, so nothing the agent does touches the real user's
# files or settings; GNOME apps forced to X11; an isolated Noyau server on it. Prints agent.env in $OUT.
# Stop: kill the pids in $OUT/*.pid. Usage: start.sh <outdir>
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?outdir}"; mkdir -p "$out"
display="${DISPLAY_NUMBER:-80}"
export SETC_OUT="$out" SETC_HERE="$here" SETC_JWM="${JWM:-$HOME/wm/x-jwm/usr/bin/jwm}" SETC_DISPLAY=":$display"
Xvfb ":$display" -screen 0 1280x800x24 >/dev/null 2>&1 & echo $! > "$out/xvfb.pid"
sleep 1
mkdir -p "$out/home/Pictures" "$out/home/Downloads" "$out/home/.config" "$out/home/.cache" "$out/home/.local/share"
cp -f "$here/wallpaper.png" "$out/home/Pictures/" 2>/dev/null
# GTK 4 ignores GTK_USE_PORTAL: no-portals makes its file dialogs open in the app, no portal runs on this bus.
# Exported before the bus starts: apps the bus activates (the terminal server) get this environment, not the shell's.
export DISPLAY="$SETC_DISPLAY" GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb HOME="$SETC_OUT/home" XDG_CONFIG_HOME="$SETC_OUT/home/.config" XDG_CACHE_HOME="$SETC_OUT/home/.cache" XDG_DATA_HOME="$SETC_OUT/home/.local/share" PULSE_SERVER=unix:/nonexistent XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_DESKTOP=gnome LANG=C.UTF-8 GTK_USE_PORTAL=0 GIO_USE_PORTAL=0 GDK_DEBUG=no-portals
dbus-run-session -- bash -c '
  /usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
  sleep 1
  "$SETC_JWM" -f "$SETC_HERE/jwmrc" >/dev/null 2>&1 &
  echo $! > "$SETC_OUT/jwm.pid"
  sleep 1
  exec node "$SETC_HERE/server.mjs"' > "$out/server.log" 2>&1 &
echo $! > "$out/pid"
for _ in $(seq 1 60); do [ -f "$out/agent.env" ] && break; sleep 1; done
sed 's/\(TOKEN=\).*/\1<hidden>/' "$out/agent.env" 2>/dev/null; echo "ready: $out/agent.env"
