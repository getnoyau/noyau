#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Runs the computer-control bench on a private virtual desktop: Xvfb, a window manager (jwm, run from a user-space
# extraction of its Debian package: no sudo), a session bus with AT-SPI and real google-chrome windows.
# Usage: run-bench.sh [bench.mjs options]. JWM=/path/to/jwm overrides the window manager; DISPLAY_NUMBER picks the display.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
display="${DISPLAY_NUMBER:-79}"
jwm="${JWM:-$HOME/wm/x-jwm/usr/bin/jwm}"
Xvfb ":$display" -screen 0 1280x800x24 >/dev/null 2>&1 &
xvfb=$!
trap 'kill $wm $xvfb 2>/dev/null' EXIT
sleep 1
export DISPLAY=":$display"
"$jwm" -f /dev/null >/dev/null 2>&1 &
wm=$!
sleep 1
dbus-run-session -- bash -c '/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 & sleep 1; exec node "$0" "$@"' "$here/bench.mjs" "$@"
