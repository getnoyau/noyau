#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Runs the computer-control bench on a private headless GNOME desktop (Wayland): no screen, no login, own session bus,
# own config; the sharing request of the portal is accepted through AT-SPI (the person clicks it once on a real desktop).
# Usage: run-bench.sh [bench.mjs options]. On a shared machine wrap it: flock ~/.suite.lock linux-wayland/run-bench.sh ...
set -u
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/approve-consent.py" ] || { echo "approve-consent.py is missing: it accepts the sharing request of the test desktop and is not published" >&2; exit 1; }
dir="$(mktemp -d "${TMPDIR:-/tmp}/noyau-wayland-bench.XXXXXX")"
approver=""
cleanup() { [ -n "$approver" ] && kill "$approver" 2>/dev/null; "$here/headless-session.sh" stop "$dir"; sleep 1; rm -rf "$dir"; }
trap cleanup EXIT
setsid "$here/headless-session.sh" start "$dir" >/dev/null 2>&1 &
for _ in $(seq 60); do [ -f "$dir/env" ] && break; sleep 1; done
[ -f "$dir/env" ] || { echo "the headless desktop did not start" >&2; exit 1; }
set -a; . "$dir/env"; set +a
python3 -W ignore "$here/approve-consent.py" 3000 >/dev/null 2>&1 &
approver=$!
export REAL_CHROME="${CHROME_BIN:-google-chrome}" CHROME_BIN="$here/chrome.sh" BENCH_HELPERS="$here/helpers.mjs"
node "$here/../bench.mjs" "$@"
