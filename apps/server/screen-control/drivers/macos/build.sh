#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Builds the helper: build.sh <output file>. Needs the Xcode command line tools (swiftc).
# No compile option is accepted: one that changed who the app serves must never reach a release.
set -e
[ $# -eq 1 ] || { echo "build.sh: only the output file, no compile option" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
out=$1
mkdir -p "$(dirname "$out")"
swiftc -O -swift-version 5 -o "$out" "$here/helper.swift" -framework AppKit -framework ApplicationServices -framework ScreenCaptureKit -framework Carbon -framework UserNotifications
codesign --force --sign - "$out" >/dev/null 2>&1 || true
