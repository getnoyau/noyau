#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Keeps one SMB share mounted on macOS, without a window or a click. Silent when the share already answers.
#   macos-smb-mount.sh smb://<user>@<host>[:port]/<share> <mount point> <password file>
# Task list on a NAS: run it from a LaunchAgent (RunAtLoad, StartInterval 30), point NOYAU_TODO_FILE inside the mount
# point and leave NOYAU_TODO_MOUNT_URI unset. The password is only read from its file: it is in no argument,
# environment or log.
# macOS asks once whether the program that reads the share may open network volumes. It remembers the answer for that
# program after a restart; another node binary is asked again.
# The mount point is a folder of its own that nobody may open (mode 000): while the share is away, a program gets
# "permission denied" there, never an empty folder it could take for an empty list or fill with local files.
set -euo pipefail
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"

PROBE_TIMEOUT_SECONDS=10
CONNECT_TIMEOUT_SECONDS=5
MOUNT_TIMEOUT_SECONDS=40
UNMOUNT_TIMEOUT_SECONDS=30
DEFAULT_SMB_PORT=445

log() { echo "[$(date '+%F %T')] $*" >&2; }
fail() { log "$*"; exit 1; }

[[ $# -eq 3 ]] || { echo "usage: $0 smb://<user>@<host>[:port]/<share> <mount point> <password file>" >&2; exit 2; }
# The address is not repeated: it may hold the password this check refuses.
URI_PATTERN='^smb://([^@/:]+)@([^@/:]+)(:([0-9]+))?/([^/]+)/?$'
[[ "$1" =~ $URI_PATTERN ]] || fail "invalid address: smb://<user>@<host>[:port]/<share> expected, without a password"
SHARE_USER="${BASH_REMATCH[1]}"
HOST="${BASH_REMATCH[2]}"
PORT="${BASH_REMATCH[4]:-$DEFAULT_SMB_PORT}"
SHARE_URL="//$SHARE_USER@$HOST:$PORT/${BASH_REMATCH[5]}"
[[ "$2" == /*/* ]] || fail "the mount point must be an absolute path"
PASSWORD_FILE="$3"
[[ "$(uname -s)" == Darwin ]] || fail "this script only runs on macOS"
mkdir -p "$(dirname "$2")"
MOUNT_POINT="$(cd -P "$(dirname "$2")" && pwd)/$(basename "$2")"

# A call on a dead share can ignore every signal: it is left behind instead of being waited for.
limited() {
  local seconds="$1" pid ticks=0
  shift
  # Without <&0 a background command reads /dev/null.
  "$@" <&0 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    (( ticks < seconds * 5 )) || { kill -9 "$pid" 2>/dev/null; disown "$pid" 2>/dev/null; return 124; }
    sleep 0.2
    ticks=$((ticks + 1))
  done
  wait "$pid"
}

# The mount table is read without touching the share.
is_mounted() { mount | grep -qF " on $MOUNT_POINT (smbfs"; }
# Attributes, not content: macOS refuses the content of a network volume to a script started by launchd.
answers() { limited "$PROBE_TIMEOUT_SECONDS" stat -f %m "$MOUNT_POINT" >/dev/null 2>&1; }

# mount_smbfs only takes a password in its arguments, which `ps` shows, or at its prompt: expect answers the prompt.
# The macOS mount service (NetFS) is not used: after one wrong password it refuses the right one until it restarts.
mount_share() {
  limited "$MOUNT_TIMEOUT_SECONDS" expect -f - "$SHARE_URL" "$MOUNT_POINT" "$PASSWORD_FILE" <<'EXPECT'
lassign $argv shareUrl mountPoint passwordFile
set timeout -1
log_user 0
set file [open $passwordFile r]
set password [string map {"\r" "" "\n" ""} [read $file]]
close $file
spawn -noecho mount_smbfs -o soft,nobrowse,forcenewsession $shareUrl $mountPoint
set reason ""
expect {
  -re {assword[^\r\n]*: *$} { send -- "$password\r"; exp_continue }
  -re {mount_smbfs: ([^\r\n]*)[\r\n]} { set reason $expect_out(1,string); exp_continue }
  eof {}
}
puts $reason
exit [lindex [wait] 3]
EXPECT
}

if is_mounted; then
  answers && exit 0
  # A dead mount makes every reader wait: without it they get an error at once.
  log "$HOST no longer answers: unmounting $MOUNT_POINT"
  limited "$UNMOUNT_TIMEOUT_SECONDS" umount -f "$MOUNT_POINT" || fail "could not unmount $MOUNT_POINT"
fi

if [[ -d "$MOUNT_POINT" ]]; then
  [[ ! -r "$MOUNT_POINT" || -z "$(ls -A "$MOUNT_POINT")" ]] || fail "$MOUNT_POINT is not empty: choose a folder of its own"
  [[ "$(stat -f %Lp "$MOUNT_POINT")" == 0 ]] || chmod 000 "$MOUNT_POINT"
else
  mkdir -m 000 "$MOUNT_POINT"
fi

[[ -r "$PASSWORD_FILE" ]] || fail "password file missing or unreadable: $PASSWORD_FILE"
nc -z -G "$CONNECT_TIMEOUT_SECONDS" "$HOST" "$PORT" >/dev/null 2>&1 || fail "$HOST:$PORT does not answer"
REASON="$(mount_share 2>/dev/null)" || true
# Another run may have mounted it meanwhile.
is_mounted || fail "$SHARE_USER@$HOST did not open the share: ${REASON:-no answer}"
answers || fail "$MOUNT_POINT is mounted but does not answer"
log "$MOUNT_POINT mounted"
