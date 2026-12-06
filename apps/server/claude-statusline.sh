#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Claude Code status line relay to Noyau without starting Node: Claude runs it on every refresh of every session.
here="${BASH_SOURCE[0]%/*}"
command -v curl >/dev/null 2>&1 || exec node "$here/claude-statusline.js" "$@"
raw=$(cat)
[ -n "$1" ] && printf '%s' "$raw" | /bin/bash "$1"

# Quotas and the context window move slowly: one report per session every 15 s is enough.
session="${NOYAU_SESSION_ID:-ppid-$PPID}"
[[ "$session" =~ ^[A-Za-z0-9_-]{1,128}$ ]] || exit 0
stamps="${XDG_RUNTIME_DIR:-/tmp}/noyau-statusline-$UID"
[ -e "$stamps" ] || mkdir -m 700 "$stamps" 2>/dev/null
# A shared /tmp could hold a directory or links planted by another user: only write into our own.
[ -d "$stamps" ] && [ ! -L "$stamps" ] && [ -O "$stamps" ] || exit 0
stamp="$stamps/$session"
[ -L "$stamp" ] && exit 0
printf -v now '%(%s)T' -1 2>/dev/null
# macOS ships bash 3.2, which lacks %(...)T.
[[ "$now" =~ ^[0-9]+$ ]] || now=$(date +%s)
last=0
[ -f "$stamp" ] && read -r last < "$stamp"
[[ "$last" =~ ^[0-9]+$ ]] || last=0
(( now - last < ${NOYAU_STATUSLINE_INTERVAL:-15} )) && exit 0
printf '%s' "$now" > "$stamp"

data_dir="${NOYAU_DATA_DIR:-$here/../.data}"
token=""
[ -r "$data_dir/access-token" ] && read -r token < "$data_dir/access-token"
[ -n "$token" ] || exit 0
url="${NOYAU_API_URL:-http://127.0.0.1:4242}"
url="${url/#https:/http:}"
headers=(-H "content-type: application/json")
[ -n "$NOYAU_SESSION_ID" ] && headers+=(-H "x-noyau-session-id: $NOYAU_SESSION_ID")
[ -n "$raw" ] || raw='{}'
# The token goes through a file descriptor, never the command line visible in ps.
printf '%s' "$raw" | curl -s -m 1 -o /dev/null -X POST "${headers[@]}" -H @<(printf 'authorization: Bearer %s\n' "$token") --data-binary @- "$url/api/hooks/claude-statusline" >/dev/null 2>&1 &
exit 0
