"""Prints "yes" when GNOME Shell itself shows a choice to shut down, restart or log out, "no" when it shows none.
Fails when that cannot be read. Reads the shell's accessibility tree (AT-SPI); nothing is changed."""
import gettext
import os
import sys
import time

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

APP = "gnome-shell"
CONTEXT = "search-result"
MENU = ("Restart\u2026", "Power Off\u2026", "Log Out\u2026")
RESULTS = ("Restart", "Power Off", "Log Out")
LANGUAGE_KEYS = (b"LANGUAGE", b"LC_ALL", b"LC_MESSAGES", b"LANG")
LOCALE_FOLDERS = ("/usr/share/locale-langpack", "/usr/share/locale")
MAX_SECONDS = 1.0
MAX_NODES = 4000
# The search starts 150 ms after the last letter.
SEARCH_SETTLE_S = 0.4


def languages(pid):
    """The languages the shell was started with: Noyau's server can have others."""
    try:
        with open(f"/proc/{pid}/environ", "rb") as file:
            pairs = dict(entry.split(b"=", 1) for entry in file.read().split(b"\0") if b"=" in entry)
    except OSError:
        pairs = os.environb
    found = [name for key in LANGUAGE_KEYS for name in pairs.get(key, b"").decode("utf-8", "ignore").split(":") if name]
    return found or ["en"]


def names(pid):
    """The shell's own words for these choices, in its language, from its own translations."""
    found = set(MENU + RESULTS)
    for folder in LOCALE_FOLDERS:
        words = gettext.translation(APP, folder, languages(pid), fallback=True)
        found.update(words.gettext(text) for text in MENU)
        found.update(words.pgettext(CONTEXT, text) for text in RESULTS)
    return {text.casefold() for text in found}


def look(shell, choices):
    """-> (is a choice shown, does the shell have the keyboard)."""
    deadline = time.monotonic() + MAX_SECONDS
    queue, seen, is_active = [shell.get_child_at_index(index) for index in range(shell.get_child_count())], 0, False
    while queue:
        if seen >= MAX_NODES or time.monotonic() > deadline:
            raise RuntimeError("the shell took too long to read")
        node = queue.pop(0)
        if node is None:
            continue
        seen += 1
        states = node.get_state_set()
        if not states.contains(Atspi.StateType.SHOWING):
            continue
        role = node.get_role()
        if role == Atspi.Role.DIALOG:  # any of the shell's dialogs: the one that ends the session confirms by itself
            return True, True
        is_active = is_active or states.contains(Atspi.StateType.ACTIVE)
        if (node.get_name() or "").strip().casefold() in choices:
            return True, True
        queue += [node.get_child_at_index(index) for index in range(node.get_child_count())]
    if not seen:
        raise RuntimeError("the shell shows nothing at all")
    return False, is_active


def main():
    Atspi.init()
    desktop = Atspi.get_desktop(0)
    apps = [desktop.get_child_at_index(index) for index in range(desktop.get_child_count())]
    shell = next((app for app in apps if app and app.get_name() == APP), None)
    if shell is None:
        raise RuntimeError("the shell does not answer")
    choices = names(shell.get_process_id())
    is_shown, is_active = look(shell, choices)
    if not is_shown and is_active:
        time.sleep(SEARCH_SETTLE_S)
        is_shown, _ = look(shell, choices)
    return "yes" if is_shown else "no"


if __name__ == "__main__":
    print(main())
    sys.stdout.flush()
