#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# A throwaway GNOME desktop with no screen and no login (gnome-shell --headless, virtual monitor), on its own session bus and
# its own config and data folders: the person's settings are never touched. Used by the tests and the bench.
# Usage: headless-session.sh start <dir> [WxH]  (runs in the foreground; writes <dir>/env when ready)  |  stop <dir>
set -u
here="$(cd "$(dirname "$0")" && pwd)"
driver_dir="$(cd "$here/../../../apps/server/screen-control/drivers/wayland" && pwd)"
action="${1:-}"; dir="${2:-}"; size="${3:-1280x800}"
[ -n "$dir" ] || { echo "usage: $0 start|stop <dir> [WxH]" >&2; exit 2; }
mkdir -p "$dir"; dir="$(cd "$dir" && pwd)"
if [ "$action" = stop ]; then
  [ -f "$dir/pid" ] && kill -- "-$(cat "$dir/pid")" 2>/dev/null
  # The document portal mounts a folder there: whoever deletes <dir> must not walk into it.
  for _ in 1 2 3 4 5 6 7 8 9 10; do mountpoint -q "$dir/run/doc" || break; sleep 0.2; done
  mountpoint -q "$dir/run/doc" && fusermount3 -uz "$dir/run/doc"
  rm -f "$dir/env" "$dir/pid"; exit 0
fi
[ "$action" = start ] || { echo "usage: $0 start|stop <dir> [WxH]" >&2; exit 2; }
# A runtime folder of its own: the accessibility bus has one fixed socket per runtime folder, so two desktops of one user
# (or this one and the person's) would take it from each other. Only the capture service of the machine is shared.
machine_runtime="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export XDG_RUNTIME_DIR="$dir/run"
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
ln -sfn "$machine_runtime/pipewire-0" "$XDG_RUNTIME_DIR/pipewire-0"
export XDG_CONFIG_HOME="$dir/config" XDG_DATA_HOME="$dir/data" XDG_CACHE_HOME="$dir/cache" XDG_STATE_HOME="$dir/state"
export GSETTINGS_BACKEND=keyfile XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_DESKTOP=gnome
mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME"
export HEADLESS_DIR="$dir" HEADLESS_SIZE="$size" HEADLESS_INSTALLER="$driver_dir/install-extension.sh"
exec setsid dbus-run-session -- bash -c '
  set -u
  # The group leader is what stop kills: everything the desktop started dies with it.
  ps -o pgid= -p $$ | tr -d "[:space:]" > "$HEADLESS_DIR/pid"
  export WAYLAND_DISPLAY="wayland-$$"
  bash "$HEADLESS_INSTALLER" > "$HEADLESS_DIR/install.log" 2>&1
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.desktop.interface toolkit-accessibility true
  gsettings set org.gnome.desktop.session idle-delay 0
  gsettings set org.gnome.desktop.screensaver lock-enabled false
  gnome-shell --headless --wayland --no-x11 --wayland-display="$WAYLAND_DISPLAY" --virtual-monitor "$HEADLESS_SIZE" > "$HEADLESS_DIR/shell.log" 2>&1 &
  for _ in $(seq 60); do gdbus call --session --dest org.gnome.Mutter.ScreenCast --object-path /org/gnome/Mutter/ScreenCast --method org.freedesktop.DBus.Peer.Ping >/dev/null 2>&1 && break; sleep 0.5; done
  export GDK_BACKEND=wayland
  /usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 &
  /usr/libexec/xdg-desktop-portal-gnome > "$HEADLESS_DIR/portal-gnome.log" 2>&1 &
  /usr/libexec/xdg-desktop-portal > "$HEADLESS_DIR/portal.log" 2>&1 &
  sleep 2
  # The extension makes its folder when GNOME turns it on.
  for _ in $(seq 40); do compgen -G "$XDG_RUNTIME_DIR/noyau-screen-*" >/dev/null && break; sleep 0.25; done
  gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.freedesktop.DBus.Properties.Set org.gnome.Shell OverviewActive "<false>" >/dev/null 2>&1
  {
    echo "DBUS_SESSION_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS"; echo "WAYLAND_DISPLAY=$WAYLAND_DISPLAY"
    echo "XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR"; echo "XDG_CONFIG_HOME=$XDG_CONFIG_HOME"; echo "XDG_DATA_HOME=$XDG_DATA_HOME"
    echo "XDG_CACHE_HOME=$XDG_CACHE_HOME"; echo "XDG_STATE_HOME=$XDG_STATE_HOME"; echo "GSETTINGS_BACKEND=keyfile"
    echo "XDG_SESSION_TYPE=wayland"; echo "XDG_CURRENT_DESKTOP=GNOME"; echo "GDK_BACKEND=wayland"
  } > "$HEADLESS_DIR/env.tmp" && mv "$HEADLESS_DIR/env.tmp" "$HEADLESS_DIR/env"
  wait
'
