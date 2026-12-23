"""A small GTK 3 application for the bench: File > New opens another window with an empty text."""
import gi

gi.require_version("Gtk", "3.0")
from gi.repository import Gtk

count = 0


def open_window(*_):
    global count
    count += 1
    window = Gtk.Window(title="Note %d" % count)
    window.set_default_size(500, 350)
    bar = Gtk.MenuBar()
    for title, entries in (("File", (("New", open_window), ("Open", None), ("Close", lambda *_: window.close()))), ("Edit", (("Undo", None), ("Redo", None)))):
        menu = Gtk.Menu()
        for label, action in entries:
            item = Gtk.MenuItem(label=label)
            if action:
                item.connect("activate", action)
            menu.append(item)
        head = Gtk.MenuItem(label=title)
        head.set_submenu(menu)
        bar.append(head)
    text = Gtk.TextView()
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    box.pack_start(bar, False, False, 0)
    box.pack_start(text, True, True, 0)
    window.add(box)
    text.grab_focus()
    window.show_all()
    window.present()


open_window()
Gtk.main()
