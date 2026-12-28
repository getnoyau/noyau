"""AT-SPI reader for Wayland. Same answers as ../page-reader.py, but Wayland clients report their controls relative to
their own window: every position is moved to screen pixels with the window place the shell extension gave
(NOYAU_SHELL_WINDOWS, JSON). Modes: password | windows | document | read TITLE | value X Y | (none: the front window)."""
import importlib.util, json, os, sys, time

import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

CALL_TIMEOUT_MS = 1500
spec = importlib.util.spec_from_file_location("page_reader", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "page-reader.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
Atspi.init()
# By default a call may take 15 s in a program that has just connected, as this one always has: one frozen application, even
# behind the others, then used up the whole time of the helper and nothing was read.
Atspi.set_timeout(CALL_TIMEOUT_MS, -1)

SHELL = []
try:
    SHELL = json.loads(os.environ.get("NOYAU_SHELL_WINDOWS") or "[]")
except ValueError:
    pass
SLACK = 4
BROWSERS = ("chrom", "firefox")
PASSWORD_SECONDS, PASSWORD_NODES = 3.0, 20_000
UNPLACED = "A menu or a bubble is open over this window: what it holds is in the text without a place, which GNOME does not tell. Find it on a screenshot."
SILENT = []  # what was asked and not learned: a call out of time, a tree not read to its end
base.SILENT = SILENT  # the shared functions note theirs in the same place


def ask(call, *args):
    """A call that runs out of time raises nothing: it answers -1, "" or None like an empty element. Only the time tells."""
    began = time.monotonic()
    try:
        return call(*args)
    finally:
        if time.monotonic() - began > 0.9 * CALL_TIMEOUT_MS / 1000:
            SILENT.append(call)
            raise TimeoutError("an application did not answer in time")


def has(node, state):
    try:
        return ask(node.get_state_set).contains(state)
    except TimeoutError:
        raise
    except Exception:
        return False


def children(node):
    return [child for child in (ask(node.get_child_at_index, n) for n in range(ask(node.get_child_count))) if child]


def pid_of(app):
    try:
        return app.get_process_id()  # answered by the bus, even for a program that hangs
    except Exception:
        return 0


def frames():
    """[(app, frame, offset)] for every top-level window of every application."""
    found = []
    desktop = Atspi.get_desktop(0)
    for index in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(index)
            found += [(app, frame, offset_of(app, frame)) for frame in children(app)]
        except Exception:
            continue
    return found


def near(box, place):
    return abs(box.width - place["width"]) <= 1 and abs(box.height - place["height"]) <= 1


def shell_match(app, frame):
    """The shell's window of an accessible frame. Chrome adds words to its accessible title ("Network error", "Memory
    usage"), so without an equal title the window of the same process with the same size and the closest title is it."""
    title, pid = ask(frame.get_name) or "", pid_of(app)
    mine = [w for w in SHELL if not pid or not w.get("pid") or w["pid"] == pid]
    same = [w for w in mine if w["title"] == title]
    if same:
        return same[0]
    if not pid:
        return None
    try:
        box = ask(frame.get_extents, Atspi.CoordType.WINDOW)
    except TimeoutError:
        raise
    except Exception:
        return None
    sized = [w for w in mine if w.get("pid") == pid and (near(box, w) or near(box, w.get("surface") or w))]
    return max(sized, key=lambda w: len(os.path.commonprefix([w["title"], title])), default=None)


def offset_of(app, frame, match=None):
    """(window_relative, dx, dy): how to turn this window's extents into screen pixels."""
    match = match or shell_match(app, frame)
    if not match:
        return (False, 0, 0)
    try:
        box = ask(frame.get_extents, Atspi.CoordType.SCREEN)
    except TimeoutError:
        raise
    except Exception:
        return (False, 0, 0)
    # An X11 client under Xwayland reports its real screen place; a Wayland client reports 0,0 and only knows its own window.
    if abs(box.x - match["x"]) <= SLACK and abs(box.y - match["y"]) <= SLACK and (match["x"] or match["y"]):
        return (False, 0, 0)
    # Chrome counts from its surface, whose shadow is outside the frame; GTK counts from the frame. The size tells which.
    surface = match.get("surface") or match
    if near(box, surface):
        return (True, surface["x"], surface["y"])
    return (True, match["x"], match["y"])


def extents(node, offset):
    relative, dx, dy = offset
    box = ask(node.get_extents, Atspi.CoordType.WINDOW if relative else Atspi.CoordType.SCREEN)
    return box.x + dx, box.y + dy, box.width, box.height


def surface_gap(node):
    """How far the place a node gives on the screen is from the one it gives in its window."""
    screen, window = (ask(node.get_extents, kind) for kind in (Atspi.CoordType.SCREEN, Atspi.CoordType.WINDOW))
    return screen.x - window.x, screen.y - window.y


def is_on_own_surface(node, offset, gap):
    """Whether a node is drawn in an open menu or popover, which Wayland places where it wants and tells no one: both its places
    are wrong. Measured with GTK 3 and Chrome: everything else, menus of a web page included, has the same gap as its window."""
    if not offset[0]:
        return False
    x, y = surface_gap(node)
    return abs(x - gap[0]) > SLACK or abs(y - gap[1]) > SLACK


def popups_of(app, window):
    """The menus that GTK keeps outside the window they belong to (right click, list of a combo box)."""
    return [frame for frame in children(app) if frame != window and ask(frame.get_role) == Atspi.Role.WINDOW and has(frame, Atspi.StateType.SHOWING)]


def in_front():
    """The shell's window that has the keyboard."""
    return next((w for w in SHELL if w.get("isActive")), None)


def proven(all_frames):
    """The one window that is surely the one in front, or None. Its own word that it is active is not enough: the one in front
    may be silent, and a window hidden behind would be read in its place."""
    wanted = in_front()
    if not wanted:
        return None
    try:
        titled = [item for item in all_frames if (ask(item[1].get_name) or "") == wanted["title"]]
        hit = [item for item in titled if not pid_of(item[0]) or pid_of(item[0]) == wanted.get("pid")]
        twins = [w for w in SHELL if w["title"] == wanted["title"] and w.get("pid") == wanted.get("pid")]
        if len(hit) != 1 or len(twins) > 1:
            # Several of that name, a title that changes or has words added (Chrome), another process number (a sandbox).
            pool = hit or [item for item in all_frames if shell_match(item[0], item[1]) is wanted] or ([] if SILENT else titled)
            hit = [item for item in pool if has(item[1], Atspi.StateType.ACTIVE)]
        if len(hit) != 1:
            return None
        app, frame, _ = hit[0]
        return app, frame, offset_of(app, frame, wanted)
    except TimeoutError:
        return None


def is_exposed(window):
    """Whether the program of this shell window is on the accessibility bus."""
    desktop = Atspi.get_desktop(0)
    apps = [desktop.get_child_at_index(n) for n in range(desktop.get_child_count())]
    return any(app and pid_of(app) == window.get("pid") for app in apps)


def front(all_frames):
    """The same for the password check. A window that only calls itself active is better than none, unless the program in front
    could have answered."""
    item, wanted = proven(all_frames), in_front()
    if item or SILENT or (wanted and is_exposed(wanted)):
        return item
    try:
        return next((item for item in all_frames if has(item[1], Atspi.StateType.ACTIVE)), None)
    except TimeoutError:
        return None


def bfs(root, limit, deadline):
    queue, seen = [root], 0
    while queue:
        if seen >= limit or time.monotonic() >= deadline:
            SILENT.append(root)
            return
        node = queue.pop(0)
        seen += 1
        yield node
        try:
            queue += children(node)
        except TimeoutError:
            continue
        except Exception:
            SILENT.append(node)


def focused(root):
    """What has the keyboard focus under root, asked in one call; None where the application cannot answer that (GTK 4)."""
    try:
        states = Atspi.StateSet.new([Atspi.StateType.FOCUSED])
        rule = Atspi.MatchRule.new(states, Atspi.CollectionMatchType.ALL, {}, Atspi.CollectionMatchType.NONE,
                                   [], Atspi.CollectionMatchType.NONE, [], Atspi.CollectionMatchType.NONE, False)
        return ask(root.get_collection_iface().get_matches, rule, Atspi.CollectionSortOrder.CANONICAL, 0, True)
    except Exception:
        return None


def shell_asks(all_frames):
    """Whether GNOME itself asks for a password (keyring, administrator rights): the keys go there, over the window that it
    still names as the one in front."""
    is_known = False
    for app, frame, _ in all_frames:
        if ask(app.get_name) != "gnome-shell":
            continue
        is_known, before = True, len(SILENT)
        known = focused(frame)
        nodes = bfs(frame, PASSWORD_NODES, time.monotonic() + PASSWORD_SECONDS) if known is None else known
        if any(ask(node.get_role) == Atspi.Role.PASSWORD_TEXT and has(node, Atspi.StateType.FOCUSED) for node in nodes):
            return True
        if len(SILENT) > before:
            raise RuntimeError("GNOME did not say whether it asks for a password")
    if SILENT and not is_known:
        raise RuntimeError("an application did not answer: it may be GNOME asking for a password")
    return False


def shown(root, roles):
    try:
        states = Atspi.StateSet.new([Atspi.StateType.SHOWING])
        rule = Atspi.MatchRule.new(states, Atspi.CollectionMatchType.ALL, {}, Atspi.CollectionMatchType.NONE,
                                   roles, Atspi.CollectionMatchType.ANY, [], Atspi.CollectionMatchType.NONE, False)
        return ask(root.get_collection_iface().get_matches, rule, Atspi.CollectionSortOrder.CANONICAL, 0, True)
    except Exception:
        return None


def has_field_and_button(dialog, deadline):
    is_field = is_button = False
    for node in bfs(dialog, PASSWORD_NODES, deadline):
        if not has(node, Atspi.StateType.SHOWING):
            continue
        is_field = is_field or has(node, Atspi.StateType.EDITABLE)
        is_button = is_button or base.ROLES.get(ask(node.get_role).value_nick.upper().replace("-", "_"), ("",))[0] == "button"
        if is_field and is_button:
            return True
    return False


def shell_frames():
    """GNOME's own frames, found by its process: asking every application its name waits for each one that hangs."""
    desktop, found = Atspi.get_desktop(0), []
    for app in [desktop.get_child_at_index(n) for n in range(desktop.get_child_count())]:
        try:
            with open(f"/proc/{pid_of(app)}/comm", encoding="utf-8") as name:
                if name.read().strip() == "gnome-shell":
                    found += [(app, frame, None) for frame in children(app)]
        except OSError:
            continue
    return found


def shell_request():
    """Whether a password request of GNOME itself is on the screen, wherever its focus is. A password shown in clear is a plain
    text field for GNOME: the request is then known by its dialog, a field with buttons ("Run a command" has none)."""
    is_known = False
    for app, frame, _ in shell_frames() or frames():
        if ask(app.get_name) != "gnome-shell":
            continue
        is_known, before, deadline = True, len(SILENT), time.monotonic() + PASSWORD_SECONDS
        known = shown(frame, [Atspi.Role.PASSWORD_TEXT, Atspi.Role.DIALOG])
        for node in bfs(frame, PASSWORD_NODES, deadline) if known is None else known:
            role = ask(node.get_role)
            if role in (Atspi.Role.PASSWORD_TEXT, Atspi.Role.DIALOG) and has(node, Atspi.StateType.SHOWING):
                if role == Atspi.Role.PASSWORD_TEXT or has_field_and_button(node, deadline):
                    return True
        if len(SILENT) > before:
            raise RuntimeError("GNOME did not say whether it asks for a password")
    if SILENT and not is_known:
        raise RuntimeError("an application did not answer: it may be GNOME asking for a password")
    return False


def password():
    """"password", "other" (the focus is elsewhere) or "none" (nothing focused, or the application exposes nothing).
    Fails when it could not find out: too long, or an application that did not answer. Never "other" for want of an answer."""
    all_frames = frames()
    if shell_asks(all_frames):
        return "password"
    item = front(all_frames)
    if not item:
        active = in_front()
        if SILENT or (active and is_exposed(active)):
            raise RuntimeError("the window in front did not say what has the focus")
        return "none"
    known = focused(item[1]) or []
    if any(ask(node.get_role) == Atspi.Role.PASSWORD_TEXT for node in known):
        return "password"
    if any(ask(node.get_child_count) == 0 for node in known):
        return "other"
    # Named with children only: that may be the frame or the document around the field, so the field is looked for in there.
    queue, seen, is_partial = known or [item[1]], 0, False
    deadline = time.monotonic() + PASSWORD_SECONDS
    while queue:
        if seen >= PASSWORD_NODES or time.monotonic() > deadline:
            raise RuntimeError("the window in front has too much to read to find the focus")
        node = queue.pop(0)
        seen += 1
        try:
            inside = children(node)
            if has(node, Atspi.StateType.FOCUSED):
                if ask(node.get_role) == Atspi.Role.PASSWORD_TEXT:
                    return "password"
                if not inside and ask(node.get_child_count) == 0:
                    return "other"
            queue += inside
        except Exception:
            is_partial = True
    if is_partial:
        raise RuntimeError("part of the window in front did not say what has the focus")
    return "none"


def browser_windows():
    deadline = time.monotonic() + base.MAX_SECONDS
    found, listed = [], []
    for app, window, offset in frames():
        try:
            if not any(word in (ask(app.get_name) or "").lower() for word in BROWSERS):
                continue
            x, y, w, h = extents(window, offset)
            if w <= 0 or h <= 0:
                continue
            url = ""
            for node in bfs(window, 2500, deadline):
                if ask(node.get_role_name) == "document web":
                    url = base.doc_url(node, Atspi) or url
                elif not url and (ask(node.get_name) or "").lower().startswith("address and search"):
                    url = base.omnibox_url(node, Atspi)
                    if url:
                        break
            # The shell's title: the core looks for it in windows() to bring that window to the front.
            match = shell_match(app, window)
            active = match["isActive"] if match else has(window, Atspi.StateType.ACTIVE)
            found.append({"title": match["title"] if match else ask(window.get_name) or "", "url": url, "x": x, "y": y, "width": w, "height": h, "active": active})
            listed.append(match)
        except Exception:
            continue
    if SILENT:
        # A browser that did not answer is told without its address: missing from the list, its page would be opened again.
        found += [{"title": w["title"], "url": "", "x": w["x"], "y": w["y"], "width": w["width"], "height": w["height"], "active": bool(w.get("isActive"))}
                  for w in SHELL if w not in listed and any(word in str(w.get("app", "")).lower() for word in BROWSERS)]
    return {"windows": found}


def titled(all_frames, title):
    for app, frame, offset in all_frames:
        try:
            if title in (ask(frame.get_name) or "", (shell_match(app, frame) or {}).get("title")):
                return app, frame, offset
        except TimeoutError:
            continue
    return None


def read_page(title=None):
    all_frames = frames()
    if title is not None:
        item = titled(all_frames, title)
    else:
        item = proven(all_frames)
        if not item and in_front() and not SILENT:
            return {"note": "The window in front does not say what it shows: use screenshots."}
        if not item and not SILENT:
            item = front(all_frames) or next((f for f in all_frames if any(w in (ask(f[0].get_name) or "").lower() for w in BROWSERS)), None)
    if not item:
        return {"note": "The window did not answer: use screenshots." if SILENT else "No window is in front."}
    app, window, offset = item
    deadline = time.monotonic() + base.MAX_SECONDS
    controls, texts, url, before = [], [], "", len(SILENT)
    is_placeless = ask(base.has_wrong_places, app)
    unplaced, is_menu_open, gap, popups = [], False, (0, 0), []
    is_web = has_list = False
    has_own_lists = ask(base.is_browser, app)
    try:
        if offset[0] and not is_placeless:
            gap, popups = surface_gap(window), popups_of(app, window)
    except Exception:
        SILENT.append(app)
    for node, is_popup in ((node, root is not window) for root in [window, *popups] for node in bfs(root, base.MAX_NODES, deadline)):
        try:
            name = ask(node.get_role).value_nick.upper().replace("-", "_")
            label = (ask(node.get_name) or "").strip()
            visible = has(node, Atspi.StateType.SHOWING) and has(node, Atspi.StateType.VISIBLE)
            if name in ("HEADING", "PARAGRAPH", "STATIC", "LABEL", "LIST_ITEM", "TABLE_CELL", "SECTION") and visible and label:
                texts.append(label)
            if name == "MENU" and visible and not base.opens_menu(node):
                continue
            if name in base.ROLES and visible and len(controls) < base.MAX_CONTROLS:
                tag, kind = base.ROLES[name]
                if is_placeless:
                    if label:
                        checked = " (on)" if has(node, Atspi.StateType.CHECKED) else ""
                        texts.append(f"[{kind or tag}] {label[:120]}{checked}")
                    continue
                x, y, w, h = extents(node, offset)
                # A list is met before its entries.
                is_own = has_own_lists and w > 0 and h > 0 and (name == "LIST_BOX" or (has_list and tag in base.LIST_ENTRIES)) and not base.is_in_page(node)
                has_list = has_list or is_own
                if w > 0 and h > 0 and (is_popup or is_on_own_surface(node, offset, gap)):
                    is_menu_open = is_menu_open or tag == "menuitem"
                    unplaced.append(label[:120])
                    if label:
                        texts.append(f"[{kind or tag}] {label[:120]}")
                elif w > 0 and h > 0:
                    entry = {"tag": tag, "type": kind, "label": label[:120], "x": x + w // 2, "y": y + h // 2, "width": w, "height": h}
                    if name in ("CHECK_BOX", "RADIO_BUTTON", "TOGGLE_BUTTON"):
                        entry["checked"] = has(node, Atspi.StateType.CHECKED)
                    if name == "LINK" and has_own_lists:
                        entry["href"] = base.link_url(node)
                    if tag == "menuitem" and base.is_in_open_menu(node):
                        entry["inMenu"] = True
                    if is_own:
                        entry["inBrowserList"] = True
                    controls.append(entry)
            elif name == "DOCUMENT_WEB":
                is_web = True
                url = url or base.doc_url(node, Atspi)
            if not url and label.lower().startswith("address and search") and name in ("ENTRY", "TEXT", "EDITBAR"):
                url = base.omnibox_url(node, Atspi)
        except Exception:
            continue
    controls.sort(key=lambda c: (c["y"] // 12, c["x"]))
    result = {"title": window.get_name() or "", "url": url, "text": "\n".join(dict.fromkeys(texts))[:base.MAX_TEXT_CHARS], "controls": controls}
    if is_web and has_list:
        result["hasOpenList"] = True
    if any(unplaced):
        result["unplaced"] = [label for label in dict.fromkeys(unplaced) if label]  # a click by name on one of them is refused
    if is_placeless:
        result["note"] = base.NO_PLACES
        result["withoutPlaces"] = True  # the core then goes to the screenshot instead of reading again
    elif len(SILENT) > before or len(controls) >= base.MAX_CONTROLS:
        result["note"] = "This window was only partly read: what is missing here may still be on a screenshot."
        result["isPartial"] = True
    elif unplaced:
        result["note"] = UNPLACED
        # An open menu takes the next click, whatever is clicked; a bubble or a popover leaves the window usable.
        if is_menu_open:
            result["isPartial"] = True
    elif not controls and not texts:
        result["note"] = "The page exposes no accessibility tree (Chrome starts it only with accessibility on): use screenshots."
    return result


def read_document():
    """The whole web page in front, line by line (../page-reader.py). Never the page of a window that only may be in front."""
    item = proven(frames())
    return base.document_in(item[1], lambda node: extents(node, item[2])) if item else {"note": "The window in front did not answer: use screenshots.", "hasGap": True}


def value_at(px, py):
    """The text of the smallest element of the window in front holding the point. Empty when none shows any, or when not
    everything was read: what is missing may be the element itself, and the value may go to the vault."""
    item = proven(frames())
    try:
        if not item or ask(base.has_wrong_places, item[0]):
            return ""
    except TimeoutError:
        return ""
    _, window, offset = item
    best, before = None, len(SILENT)
    try:
        gap = surface_gap(window)
    except Exception:
        return ""
    for node in bfs(window, base.MAX_NODES, time.monotonic() + base.MAX_SECONDS):
        try:
            x, y, w, h = extents(node, offset)
            if w > 0 and h > 0 and x <= px <= x + w and y <= py <= y + h:
                if is_on_own_surface(node, offset, gap):
                    return ""  # found at a wrong place
                try:
                    text = ask(Atspi.Text.get_text, node, 0, ask(Atspi.Text.get_character_count, node))
                except Exception:
                    text = ""
                text = (text or "").replace("\ufffc", "").strip() or (ask(node.get_name) or "").strip()
                if text and (best is None or w * h < best[0]):
                    best = (w * h, text)
        except Exception:
            continue
        if len(SILENT) > before:
            break
    return best[1] if best and len(SILENT) == before else ""


def main(argv):
    mode = argv[0] if argv else ""
    if mode == "password":
        return password()
    if mode == "asked":
        return "yes" if shell_request() else "no"
    if mode == "windows":
        return json.dumps(browser_windows())
    if mode == "read":
        return json.dumps(read_page(argv[1]))
    if mode == "document":
        return json.dumps(read_document())
    if mode == "value":
        return json.dumps({"value": value_at(int(argv[1]), int(argv[2]))})
    return json.dumps(read_page())


if __name__ == "__main__":
    print(main(sys.argv[1:]))
    sys.stdout.flush()
