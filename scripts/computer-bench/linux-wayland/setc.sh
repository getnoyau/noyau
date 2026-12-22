#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# The scratch desktop of the computer-goals evaluation (set C) under Wayland: headless GNOME with a throwaway HOME and an
# isolated Noyau server on it. Stays in the foreground until stopped, so the machine's lock can wrap it:
#   flock -o ~/.suite.lock setc.sh <outdir>     then drive it with <outdir>/agent.env; stop: kill <outdir>/runner.pid
set -u
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/approve-consent.py" ] || { echo "approve-consent.py is missing: it accepts the sharing request of the test desktop and is not published" >&2; exit 1; }
out="${1:?outdir}"; mkdir -p "$out/home"; out="$(cd "$out" && pwd)"
echo $$ > "$out/runner.pid"
approver="" server=""
cleanup() { trap - EXIT; [ -n "$server" ] && kill "$server" 2>/dev/null && wait "$server" 2>/dev/null; [ -n "$approver" ] && kill "$approver" 2>/dev/null; "$here/headless-session.sh" stop "$out/desktop"; rm -f "$out/agent.env" "$out/runner.pid"; }
trap cleanup EXIT; trap 'exit 0' TERM INT
export HOME="$out/home" LANG=C.UTF-8
mkdir -p "$HOME/Desktop" "$HOME/Pictures" "$HOME/Downloads" "$HOME/Documents"
cp -f "$here/../setc/wallpaper.png" "$HOME/Pictures/"
# The usual folders of a person, no sound server (the machine's own volume stays as it is), and a Chrome that does not wait
# for a keyring this desktop does not have.
mkdir -p "$out/desktop/config" "$out/desktop/data/applications"
for name in DESKTOP:Desktop DOWNLOAD:Downloads PICTURES:Pictures DOCUMENTS:Documents; do echo "XDG_${name%%:*}_DIR=\"\$HOME/${name##*:}\""; done > "$out/desktop/config/user-dirs.dirs"
sed 's#^Exec=/usr/bin/google-chrome-stable#& --ozone-platform=wayland --password-store=basic --no-first-run --no-default-browser-check --force-renderer-accessibility#' /usr/share/applications/google-chrome.desktop > "$out/desktop/data/applications/google-chrome.desktop"
export PULSE_SERVER=unix:/nonexistent
"$here/headless-session.sh" start "$out/desktop" >/dev/null 2>&1 &
for _ in $(seq 60); do [ -f "$out/desktop/env" ] && break; sleep 1; done
[ -f "$out/desktop/env" ] || { echo "the headless desktop did not start" >&2; exit 1; }
set -a; . "$out/desktop/env"; set +a
python3 -W ignore "$here/approve-consent.py" 7200 >/dev/null 2>&1 &
approver=$!
cd "$here/../../.." || exit 1  # the isolated server starts from the repository
SETC_OUT="$out" node "$here/setc-server.mjs" > "$out/server.log" 2>&1 &
server=$!
wait "$server"
