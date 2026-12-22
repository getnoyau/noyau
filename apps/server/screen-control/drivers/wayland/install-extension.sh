#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-only
# Installs, or updates, Noyau's GNOME Shell extension for the user who runs it, and turns it on. GNOME loads it at the next login.
set -eu
uuid="noyau-screen@getnoyau"
here="$(cd "$(dirname "$0")" && pwd)"
folder="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
mkdir -p "$folder"
rm -rf "${folder:?}/$uuid"
# A real copy: the shell must be able to read it.
cp -r "$here/extension/$uuid" "$folder/"
python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio
settings = Gio.Settings.new("org.gnome.shell")
enabled = settings.get_strv("enabled-extensions")
if sys.argv[1] not in enabled:
    settings.set_strv("enabled-extensions", [*enabled, sys.argv[1]])
Gio.Settings.sync()
if settings.get_boolean("disable-user-extensions"):
    print("GNOME has all extensions turned off: turn them on in the Extensions application.")
PY
echo "Installed. Log out and back in once, then open screen control again."
