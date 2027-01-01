#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Widgets with example data in an iOS simulator, for screenshots. The app built here (NOYAU_WIDGET_DEMO) loads no
# web interface and looks for no server. Never run the normal build in a simulator on a network with a live Noyau.
#   scripts/widget-demo-ios.sh build <udid>
#   scripts/widget-demo-ios.sh check <udid>
#   scripts/widget-demo-ios.sh shot <udid> "<waiting stale long logo alert>" <file.png> [seconds]
# check and shot refuse a simulator connected to ports 4242/4243 anywhere, or to an IP in NOYAU_LIVE_HOSTS.
set -eu
command=${1:?build, check or shot}
udid=${2:?simulator udid}
root=$(cd "$(dirname "$0")/.." && pwd)
derived=${NOYAU_DEMO_DERIVED:-${TMPDIR:-/tmp}/noyau-widget-demo}
app=$derived/Build/Products/Debug-iphonesimulator/App.app
bundle=com.getnoyau.app

check() {
  pid=$(xcrun simctl spawn "$udid" launchctl list | awk -v id="$bundle" 'index($3, id) { print $1; exit }')
  case $pid in
    ''|-) ;;
    *) if lsof -nP -a -p "$pid" -i 2>/dev/null | grep -q .; then echo "The demo app has a network connection." >&2; exit 1; fi ;;
  esac
  # Remote ends only: this Mac's own address is the local end of everything a simulator sends.
  remotes=':4242$ :4243$'
  for host in ${NOYAU_LIVE_HOSTS:-}; do remotes="$remotes ^$(echo "$host" | sed 's/\./\\./g'):"; done
  pattern=$(echo "$remotes" | tr ' ' '|')
  for found in $(lsof -nP -i 2>/dev/null | awk -v live="$pattern" '$9 ~ /->/ { split($9, ends, "->"); if (ends[2] ~ live) print $2 }' | sort -u); do
    case $(ps -o command= -p "$found") in
      *CoreSimulator*|*"$udid"*) echo "A simulator process is connected to a live server: pid $found." >&2; exit 1 ;;
    esac
  done
  echo "No connection from the simulator."
}

case $command in
  build)
    xcodebuild -project "$root/apps/mobile/ios/App/App.xcodeproj" -scheme App -configuration Debug \
      -destination "platform=iOS Simulator,id=$udid" -derivedDataPath "$derived" \
      'OTHER_SWIFT_FLAGS=$(inherited) -DNOYAU_WIDGET_DEMO' build -quiet
    rm -rf "$app/public"
    xcrun simctl uninstall "$udid" "$bundle" 2>/dev/null || true
    xcrun simctl install "$udid" "$app"
    ;;
  check) check ;;
  shot)
    words=${3:?demo words}
    file=${4:?output file}
    xcrun simctl terminate "$udid" "$bundle" >/dev/null 2>&1 || true
    xcrun simctl terminate "$udid" com.apple.Preferences >/dev/null 2>&1 || true
    xcrun simctl launch "$udid" "$bundle" -widgetDemo "$words" >/dev/null
    sleep 3
    check
    xcrun simctl launch "$udid" com.apple.Preferences >/dev/null
    sleep "${5:-8}"
    xcrun simctl io "$udid" screenshot --mask=black "$file" >/dev/null 2>&1
    echo "$file"
    ;;
  *) echo "Unknown command: $command" >&2; exit 2 ;;
esac
