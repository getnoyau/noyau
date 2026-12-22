"""With "windows": prints the browser windows of every process: title, address of the page shown, place and whether in front.
With "read TITLE": reads the browser window with that exact title instead of the front one.
With "value X Y": prints the text of the field or element under that screen point (a key a console shows).
Otherwise prints JSON for the page in the front window: its title, text and the controls that can be clicked or typed in, each
with the centre in screen pixels. Reads the desktop's accessibility tree (AT-SPI); nothing is changed.
{"title": str, "url": str, "text": str, "controls": [{"tag", "type", "label", "x", "y", "width", "height", "checked"?, "hidden"?}], "note"?, "withoutPlaces"?}"""
import json
import os
import sys
import time

DEBUG = bool(os.environ.get("NOYAU_PAGE_DEBUG"))
MAX_SECONDS = 6.0
CALL_TIMEOUT_MS = 1500
MAX_NODES = 12000
MAX_TEXT_CHARS = 20000
MAX_CONTROLS = 150
NO_PLACES = "This application (GTK 4) gives wrong places for its controls: they are listed in the text without a place. Find them on a screenshot."
ROLES = {
    "PUSH_BUTTON": ("button", ""), "BUTTON": ("button", ""), "LINK": ("a", ""), "TEXT": ("input", "text"), "ENTRY": ("input", "text"),
    "PASSWORD_TEXT": ("input", "password"), "CHECK_BOX": ("input", "checkbox"), "RADIO_BUTTON": ("input", "radio"),
    "COMBO_BOX": ("select", ""), "TOGGLE_BUTTON": ("button", "toggle"), "MENU_ITEM": ("menuitem", ""),
    "PAGE_TAB": ("tab", ""), "LIST_ITEM": ("listitem", ""), "OPTION": ("option", ""), "LIST_BOX": ("listbox", ""), "RADIO_MENU_ITEM": ("menuitem", ""), "CHECK_MENU_ITEM": ("menuitem", ""), "SPIN_BUTTON": ("input", "number"), "SLIDER": ("input", "range"),
}


def connect(Atspi):
    """A call can hang (seen with Chrome). By default each may take 15 s in a program that has just connected, as this one always
    has: the caller would give up first and learn nothing."""
    Atspi.init()
    Atspi.set_timeout(CALL_TIMEOUT_MS, -1)


def has_wrong_places(app):
    """GTK 4 reports each control from its own container, not from the screen (seen in 4.22 under X11: every header button at
    17,17), and answers "what is at this point" the same way: nothing there can correct it."""
    try:
        return app.get_toolkit_name() == "GTK" and (app.get_toolkit_version() or "").startswith("4")
    except Exception:
        return False


def value_at(px, py):
    """The text of the smallest element holding the point, empty when none shows any."""
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
    except (ImportError, ValueError):
        return ""
    connect(Atspi)
    deadline = time.monotonic() + MAX_SECONDS
    desktop = Atspi.get_desktop(0)
    queue = []
    for index in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(index)
            if has_wrong_places(app):
                continue
            queue += [app.get_child_at_index(item) for item in range(app.get_child_count())]
        except Exception:
            continue
    best = None
    seen = 0
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        if not node:
            continue
        try:
            box = node.get_extents(Atspi.CoordType.SCREEN)
            if box.width > 0 and box.height > 0 and box.x <= px <= box.x + box.width and box.y <= py <= box.y + box.height:
                area = box.width * box.height
                text = ""
                try:
                    text = Atspi.Text.get_text(node, 0, Atspi.Text.get_character_count(node))
                except Exception:
                    text = ""
                text = (text or "").replace("\ufffc", "").strip() or (node.get_name() or "").strip()
                if text and (best is None or area < best[0]):
                    best = (area, text)
            queue += [child for child in (node.get_child_at_index(item) for item in range(node.get_child_count())) if child]
        except Exception:
            continue
    return best[1] if best else ""


def doc_url(node, Atspi):
    """The address of a web document node, when the browser serves it."""
    try:
        return node.get_attributes().get("DocURL", "")
    except Exception:
        return ""


def omnibox_url(node, Atspi):
    """The text of the address bar (Chrome shows the address of the page in front, often without the scheme)."""
    try:
        text = Atspi.Text.get_text(node, 0, Atspi.Text.get_character_count(node)).strip()
    except Exception:
        return ""
    if not text or " " in text:
        return ""
    return text if "://" in text else "http://" + text


def browser_windows():
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
    except (ImportError, ValueError):
        return {"windows": []}
    connect(Atspi)
    deadline = time.monotonic() + MAX_SECONDS
    desktop = Atspi.get_desktop(0)
    found = []
    for index in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(index)
            if not any(word in (app.get_name() or "").lower() for word in ("chrom", "firefox")):
                continue
            for item in range(app.get_child_count()):
                window = app.get_child_at_index(item)
                if not window:
                    continue
                box = window.get_extents(Atspi.CoordType.SCREEN)
                if box.width <= 0 or box.height <= 0:
                    continue
                active = window.get_state_set().contains(Atspi.StateType.ACTIVE)
                url = ""
                queue = [window]
                seen = 0
                while queue and seen < 2500 and time.monotonic() < deadline:
                    node = queue.pop(0)
                    seen += 1
                    try:
                        if node.get_role_name() == "document web":
                            url = doc_url(node, Atspi) or url
                        elif not url and (node.get_name() or "").lower().startswith("address and search"):
                            url = omnibox_url(node, Atspi)
                            if url:
                                break
                        queue += [child for child in (node.get_child_at_index(n) for n in range(node.get_child_count())) if child]
                    except Exception:
                        continue
                found.append({"title": window.get_name() or "", "url": url, "x": box.x, "y": box.y, "width": box.width, "height": box.height, "active": active})
        except Exception:
            continue
    return {"windows": found}


def main(title=None):
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
    except (ImportError, ValueError):
        return {"note": "The accessibility service is not available on this computer: use screenshots."}
    connect(Atspi)
    deadline = time.monotonic() + MAX_SECONDS
    desktop = Atspi.get_desktop(0)

    def has(node, state):
        try:
            return node.get_state_set().contains(state)
        except Exception:
            return False

    windows = []
    for index in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(index)
            windows += [(app, app.get_child_at_index(item)) for item in range(app.get_child_count())]
        except Exception:
            continue
    active = [(app, window) for app, window in windows if window and has(window, Atspi.StateType.ACTIVE)]
    if title is not None:
        active = [(app, window) for app, window in windows if window and (window.get_name() or "") == title][:1]
    if not active:
        # No window manager marks one active (a bare X server): the first browser window.
        active = [(app, window) for app, window in windows if window and any(word in (app.get_name() or "").lower() for word in ("chrom", "firefox"))]
    if not active:
        return {"note": "No window is in front."}
    app, window = active[0]
    is_placeless = has_wrong_places(app)
    title = window.get_name() or ""
    controls = []
    texts = []
    seen = 0
    url = ""
    queue = [window]
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        try:
            role = node.get_role()
            name = role.value_nick.upper().replace("-", "_") if hasattr(role, "value_nick") else ""
            label = (node.get_name() or "").strip()
            if DEBUG and label:
                sys.stderr.write("%s|%s|showing=%s visible=%s\n" % (name, label[:30], has(node, Atspi.StateType.SHOWING), has(node, Atspi.StateType.VISIBLE)))
            visible = has(node, Atspi.StateType.SHOWING) and has(node, Atspi.StateType.VISIBLE)
            if name in ("HEADING", "PARAGRAPH", "STATIC", "LABEL", "LIST_ITEM", "TABLE_CELL", "SECTION") and visible and label:
                texts.append(label)
            if name in ROLES and visible and is_placeless:
                if label:
                    tag, kind = ROLES[name]
                    texts.append("[%s] %s%s" % (kind or tag, label[:120], " (on)" if has(node, Atspi.StateType.CHECKED) else ""))
            elif name in ROLES and visible and len(controls) < MAX_CONTROLS:
                tag, kind = ROLES[name]
                box = node.get_extents(Atspi.CoordType.SCREEN)
                if box.width > 0 and box.height > 0:
                    item = {"tag": tag, "type": kind, "label": label[:120], "x": box.x + box.width // 2, "y": box.y + box.height // 2, "width": box.width, "height": box.height}
                    if name in ("CHECK_BOX", "RADIO_BUTTON", "TOGGLE_BUTTON"):
                        item["checked"] = has(node, Atspi.StateType.CHECKED)
                    controls.append(item)
            elif name == "DOCUMENT_WEB" and not url:
                url = doc_url(node, Atspi)
            if not url and label.lower().startswith("address and search") and name in ("ENTRY", "TEXT", "EDITBAR"):
                url = omnibox_url(node, Atspi)
            queue += [child for child in (node.get_child_at_index(item) for item in range(node.get_child_count())) if child]
        except Exception:
            continue
    controls.sort(key=lambda item: (item["y"] // 12, item["x"]))
    result = {"title": title, "url": url, "text": "\n".join(dict.fromkeys(texts))[:MAX_TEXT_CHARS], "controls": controls}
    if is_placeless:
        result["note"] = NO_PLACES
        result["withoutPlaces"] = True
    elif not controls and not texts:
        result["note"] = "The page exposes no accessibility tree (Chrome starts it only with accessibility on): use screenshots."
    return result


if __name__ == "__main__":
    if len(sys.argv) == 2 and sys.argv[1] == "windows":
        print(json.dumps(browser_windows()))
    elif len(sys.argv) == 3 and sys.argv[1] == "read":
        print(json.dumps(main(sys.argv[2])))
    elif len(sys.argv) == 4 and sys.argv[1] == "value":
        print(json.dumps({"value": value_at(int(sys.argv[2]), int(sys.argv[3]))}))
    else:
        print(json.dumps(main()))
    sys.stdout.flush()
