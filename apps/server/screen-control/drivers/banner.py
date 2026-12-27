"""The banner on the computer's own screen while an agent controls it. One JSON line per change on stdin ({"name": ...});
the window goes away when stdin ends, so it never outlives the server. It is an X11 override-redirect window: it takes no
focus, is in no window list, and lets every click through. The same words as wayland/extension/."""
import ctypes
import json
import locale
import os
import sys

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("GdkX11", "3.0")
from gi.repository import Gdk, GdkX11, GLib, Gtk  # noqa: E402, F401

# The screen belongs to the person at it: their language, not the agent's.
TEXTS = {
    "en": ("{name} is controlling this computer", "An agent", "Ctrl+Alt+Esc to stop"),
    "fr": ("{name} contrôle cet ordinateur", "Un agent", "Ctrl+Alt+Échap pour arrêter"),
    "es": ("{name} está controlando este equipo", "Un agente", "Ctrl+Alt+Esc para detenerlo"),
    "de": ("{name} steuert diesen Computer", "Ein Agent", "Ctrl+Alt+Esc zum Stoppen"),
}
# The window manager does not stack this window: it is put back on top of whatever opened since.
RAISE_MS = 1000
CSS = b"""
window { background: #1f1f23; }
label { color: #ffffff; font-size: 13px; }
label.dot { color: #ff5d52; }
label.hint { color: #c9c9d1; }
"""


def language():
    for key in ("LC_ALL", "LC_MESSAGES", "LANG"):
        value = os.environ.get(key)
        if value:
            return value[:2].lower()
    return "en"


def let_clicks_through(xid):
    """Gives the window an empty input shape (X Shape extension), so that every click goes to what is under it. Through the
    C libraries: the cairo bridge of PyGObject, which GTK would need for this, is not installed everywhere."""
    x11 = ctypes.CDLL("libX11.so.6")
    shape = ctypes.CDLL("libXext.so.6")
    x11.XOpenDisplay.restype = ctypes.c_void_p
    display = ctypes.c_void_p(x11.XOpenDisplay(None))
    if not display.value:
        raise RuntimeError("no X display")
    input_shape, replace, unsorted = 2, 0, 0
    shape.XShapeCombineRectangles(display, ctypes.c_ulong(xid), input_shape, 0, 0, None, 0, replace, unsorted)
    x11.XSync(display, 0)
    x11.XCloseDisplay(display)


def main():
    try:
        locale.setlocale(locale.LC_ALL, "")
    except locale.Error:
        pass
    title_text, someone, hint_text = TEXTS.get(language(), TEXTS["en"])
    provider = Gtk.CssProvider()
    provider.load_from_data(CSS)
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    window = Gtk.Window(type=Gtk.WindowType.POPUP)
    window.set_title("Noyau screen control")
    window.set_accept_focus(False)
    row = Gtk.Box(spacing=10, margin_start=14, margin_end=14, margin_top=7, margin_bottom=7)
    title = Gtk.Label()
    for label, style in ((Gtk.Label(label="●"), "dot"), (title, "title"), (Gtk.Label(label=hint_text), "hint")):
        label.get_style_context().add_class(style)
        row.add(label)
    window.add(row)

    def place(*_):
        display = Gdk.Display.get_default()
        monitor = display.get_primary_monitor() or display.get_monitor(0)
        area = monitor.get_geometry()
        width = window.get_preferred_size()[1].width
        window.resize(1, 1)
        window.move(area.x + max(0, (area.width - width) // 2), area.y)

    # After GTK, which sets the shape itself when it shows or resizes the window. Fatal when it fails: a banner that takes
    # the clicks would be worse than none.
    def reshape(*_):
        if not window.get_window():
            return
        try:
            Gdk.Display.get_default().sync()
            let_clicks_through(window.get_window().get_xid())
        except Exception:
            os._exit(1)

    def show(name):
        title.set_text(title_text.format(name=name or someone))
        window.show_all()
        place()
        reshape()

    def read(_source, condition):
        line = sys.stdin.readline() if condition & GLib.IO_IN else ""
        if not line:
            Gtk.main_quit()
            return False
        show(str(json.loads(line).get("name") or "")[:60])
        return True

    def keep_on_top():
        if window.get_window():
            window.get_window().raise_()
        return True

    Gdk.Screen.get_default().connect("monitors-changed", place)
    window.connect_after("size-allocate", reshape)
    window.connect_after("map-event", reshape)
    GLib.io_add_watch(sys.stdin.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, read)
    GLib.timeout_add(RAISE_MS, keep_on_top)
    Gtk.main()


if __name__ == "__main__":
    main()
