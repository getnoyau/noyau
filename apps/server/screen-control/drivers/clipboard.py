"""Pastes long or non-ASCII text through the clipboard and gives the person's clipboard back. Protocol on stdin/stdout, one
line each: reads the text (JSON string) from the first stdin line, takes the clipboard and prints "ready"; on "restore"
puts the person's previous text back and prints "restored", then keeps serving it until something else takes the clipboard."""
import json
import signal
import sys
import threading
import time

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, GLib, Gtk  # noqa: E402

MAX_IDLE_SECONDS = 600


def main():
    # Whatever blocks (no X server, no bus), this process ends by itself.
    signal.alarm(MAX_IDLE_SECONDS + 30)
    text = json.loads(sys.stdin.readline())
    clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
    previous = clipboard.wait_for_text()
    clipboard.set_text(text, -1)
    clipboard.store()
    print("ready", flush=True)

    def wait_restore():
        for line in sys.stdin:
            if line.strip() == "restore":
                GLib.idle_add(restore)
                return
        GLib.idle_add(restore)

    def restore():
        if previous is None:
            clipboard.clear()
        else:
            clipboard.set_text(previous, -1)
            clipboard.store()
        print("restored", flush=True)
        # Our own set above fires an owner change too: only a later one means somebody else copied.
        GLib.timeout_add(500, lambda: clipboard.connect("owner-change", lambda *_: Gtk.main_quit()) and False)
        GLib.timeout_add_seconds(MAX_IDLE_SECONDS, Gtk.main_quit)
        return False

    threading.Thread(target=wait_restore, daemon=True).start()
    Gtk.main()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"error {error}", flush=True)
        sys.exit(1)
