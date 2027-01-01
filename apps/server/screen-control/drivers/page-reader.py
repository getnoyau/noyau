"""Reads the desktop's accessibility tree (AT-SPI); nothing is changed. Prints JSON:
"front WINDOW" (default): the page in the front window: its title, text and the controls that can be clicked or typed in, each
with the centre in screen pixels.
{"title": str, "url": str, "text": str, "controls": [{"tag", "type", "label", "x", "y", "width", "height", "checked"?, "inMenu"?}], "note"?, "withoutPlaces"?, "isPartial"?}
"read TITLE": the same for the window with that exact title.
"document WINDOW": the whole web page in front, line by line in its own order, for a text that has to be read to its end:
{"title", "url", "lines": [{"text", "kind", "box"?}], "links": [{"label", "href"}], "fields": [{"label", "isFilled"}], "isTruncated", "hasGap", "note"?}
"windows": the browser windows of every process: title, address of the page shown, place and whether in front.
"value X Y WINDOW": {"value"}, the text of the element under that screen point in that window (a key a console shows).
"field WINDOW": {"value"}, the text of the focused editable field of the front window, null when nothing can say.
"password WINDOW": {"focus"}: "password", "other" or "none"; fails when it could not find out.
WINDOW is what the window system says: {"pid", "title"}, {} when no window has the keyboard, null when it cannot tell."""
import json
import os
import re
import sys
import time

try:
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
except (ImportError, ValueError):
    Atspi = None

DEBUG = bool(os.environ.get("NOYAU_PAGE_DEBUG"))
MAX_SECONDS = 6.0
FOCUS_SECONDS = 3.0
DOCUMENT_SECONDS = 12.0
CALL_TIMEOUT_MS = 1500
MAX_NODES = 12000
MAX_DEPTH = 100
MAX_FOCUS_NODES = 20000
MAX_TEXT_CHARS = 20000
MAX_TITLE_CHARS = 200
MAX_URL_CHARS = 2000  # a cut address would lead elsewhere: a longer one is left out
MAX_CONTROLS = 2000  # the core shows the agent fewer, and looks for a name in all of them
NO_PLACES = "This application (GTK 4) gives wrong places for its controls: they are listed in the text without a place. Find them on a screenshot."
UNANSWERED = "The window in front did not answer: use screenshots."
BROWSERS = ("chrom", "firefox")
LIST_ENTRIES = ("listitem", "option", "menuitem")
ROLES = {
    "PUSH_BUTTON": ("button", ""), "BUTTON": ("button", ""), "LINK": ("a", ""), "TEXT": ("input", "text"), "ENTRY": ("input", "text"),
    "PASSWORD_TEXT": ("input", "password"), "CHECK_BOX": ("input", "checkbox"), "RADIO_BUTTON": ("input", "radio"),
    "COMBO_BOX": ("select", ""), "TOGGLE_BUTTON": ("button", "toggle"), "MENU_ITEM": ("menuitem", ""),
    "MENU": ("menuitem", ""), "PAGE_TAB": ("tab", ""), "LIST_ITEM": ("listitem", ""), "OPTION": ("option", ""), "LIST_BOX": ("listbox", ""), "RADIO_MENU_ITEM": ("menuitem", ""), "CHECK_MENU_ITEM": ("menuitem", ""), "SPIN_BUTTON": ("input", "number"), "SLIDER": ("input", "range"),
}
SILENT = []  # calls that ran out of time: what they would have told is unknown


def connect():
    """A call can hang (seen with Chrome). By default each may take 15 s in a program that has just connected, as this one always
    has: the caller would give up first and learn nothing."""
    Atspi.init()
    Atspi.set_timeout(CALL_TIMEOUT_MS, -1)


def ask(call, *args):
    """A call that runs out of time raises nothing: it answers -1, "" or None like an empty element. Only the time tells."""
    began = time.monotonic()
    try:
        return call(*args)
    finally:
        if time.monotonic() - began > 0.9 * CALL_TIMEOUT_MS / 1000:
            SILENT.append(call)
            raise TimeoutError


def has(node, state):
    try:
        return ask(node.get_state_set).contains(state)
    except Exception:
        return False


def children(node):
    return [child for child in (ask(node.get_child_at_index, item) for item in range(ask(node.get_child_count))) if child]


def text_in(node):
    return ask(Atspi.Text.get_text, node, 0, ask(Atspi.Text.get_character_count, node)) or ""


def applications():
    desktop = Atspi.get_desktop(0)
    return [app for app in (desktop.get_child_at_index(index) for index in range(desktop.get_child_count())) if app]


def pid_of(app):
    # Answered by the bus, even for a program that hangs.
    try:
        return app.get_process_id()
    except Exception:
        return 0


def windows_of(apps):
    found = []
    for app in apps:
        try:
            found += [(app, window) for window in children(app)]
        except Exception:
            continue
    return found


def title_of(window):
    try:
        return ask(window.get_name) or ""
    except Exception:
        return ""


def active_of(pairs):
    return [pair for pair in pairs if has(pair[1], Atspi.StateType.ACTIVE)]


def split(wanted):
    """The applications of the wanted window's process, and the others."""
    apps = applications()
    mine = [app for app in apps if wanted and wanted.get("pid") and pid_of(app) == wanted["pid"]]
    return mine, [app for app in apps if app not in mine]


def proven(wanted):
    """The one window that is surely the wanted one, or None. A window that calls itself active is not enough: the one in front
    may be frozen, and another one, hidden behind, would be read in its place."""
    if not wanted:
        return None
    mine, others = split(wanted)
    is_titled = lambda pair: title_of(pair[1])[:MAX_TITLE_CHARS] == wanted.get("title")
    own = windows_of(mine)
    same = [pair for pair in own if is_titled(pair)]
    if len(same) == 1:
        return same[0]
    # The title changes while a page loads, and Chrome adds words to the one it gives here.
    active = active_of(same or own)
    if not active and not SILENT:
        # A program in a sandbox gives another process number.
        active = active_of([pair for pair in windows_of(others) if is_titled(pair)])
    return active[0] if len(active) == 1 and not SILENT else None


def in_front(wanted):
    """-> (pair, note): the window to read, or why there is none."""
    if wanted is not None:
        pair = proven(wanted)
        if pair:
            return pair, None
        return None, UNANSWERED if SILENT else "The window in front does not say what it shows: use screenshots." if wanted else "No window is in front."
    pairs = windows_of(applications())
    active = active_of(pairs)
    if not active:
        # Nothing marks one active (a bare X server): the first browser window.
        active = [pair for pair in pairs if any(word in title_of(pair[0]).lower() for word in BROWSERS)]
    if SILENT:
        return None, UNANSWERED
    return (active[0], None) if active else (None, "No window is in front.")


def has_wrong_places(app):
    """GTK 4 reports each control from its own container, not from the screen (seen in 4.22 under X11: every header button at
    17,17), and answers "what is at this point" the same way: nothing there can correct it. No answer counts as wrong places."""
    try:
        return ask(app.get_toolkit_name) == "GTK" and (ask(app.get_toolkit_version) or "").startswith("4")
    except TimeoutError:
        return True
    except Exception:
        return False


def value_at(px, py, wanted):
    """The text of the smallest element of that window holding the point, empty when none shows any, or when
    not everything was read: what is missing may be the element itself, and the value may go to the vault."""
    pair = proven(wanted)
    if not pair or has_wrong_places(pair[0]):
        return ""
    known = len(SILENT)
    deadline = time.monotonic() + MAX_SECONDS
    queue = [pair[1]]
    best = None
    seen = 0
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        try:
            box = ask(node.get_extents, Atspi.CoordType.SCREEN)
            if box.width > 0 and box.height > 0 and box.x <= px <= box.x + box.width and box.y <= py <= box.y + box.height:
                area = box.width * box.height
                try:
                    text = text_in(node)
                except Exception:
                    text = ""
                text = text.replace("\ufffc", "").strip() or (ask(node.get_name) or "").strip()
                if text and (best is None or area < best[0]):
                    best = (area, text)
            queue += children(node)
        except Exception:
            pass
        if len(SILENT) > known:
            return ""
    return best[1] if best and not queue else ""


def focused(window):
    """What has the keyboard focus in a window, asked in one call; [] where the application cannot answer that (GTK 4)."""
    try:
        states = Atspi.StateSet.new([Atspi.StateType.FOCUSED])
        rule = Atspi.MatchRule.new(states, Atspi.CollectionMatchType.ALL, {}, Atspi.CollectionMatchType.NONE,
                                   [], Atspi.CollectionMatchType.NONE, [], Atspi.CollectionMatchType.NONE, False)
        return list(ask(window.get_collection_iface().get_matches, rule, Atspi.CollectionSortOrder.CANONICAL, 0, True) or [])
    except Exception:
        return []


def focus_in(window, deadline):
    """-> ("password" | "other" | "none", whether everything was read). The focus may be named with children only: that is the
    frame or the document around the field, which is then looked for in there."""
    known = len(SILENT)
    # Breadth first: dialogs are shallow, and a huge page must not hide them.
    queue = focused(window) or [window]
    seen = 0
    while queue:
        if seen >= MAX_FOCUS_NODES or time.monotonic() > deadline:
            return "none", False
        node = queue.pop(0)
        seen += 1
        try:
            inside = children(node)
            if ask(node.get_state_set).contains(Atspi.StateType.FOCUSED):
                if ask(node.get_role) == Atspi.Role.PASSWORD_TEXT:
                    return "password", True
                if not inside:
                    return "other", True
            queue += inside
        except Exception:
            continue
    return "none", len(SILENT) == known


def focus_of(pairs):
    """The same for several windows: a password in any of them wins."""
    deadline = time.monotonic() + FOCUS_SECONDS
    found = [focus_in(window, deadline) for _, window in pairs]
    names = [focus for focus, _ in found]
    return next((focus for focus in ("password", "other") if focus in names), "none"), all(is_whole for _, is_whole in found)


def password_focus(wanted):
    pair = proven(wanted)
    if wanted and not pair and SILENT:
        raise TimeoutError("the window in front did not say what has the focus")
    mine, others = split(wanted)
    front = [pair] if pair else windows_of(mine)
    focus, is_whole = focus_of(front)
    if focus == "none" and not is_whole:
        raise TimeoutError("the window in front did not say what has the focus")
    if focus == "password":
        return focus
    known = len(SILENT)
    # The desktop shell asks for passwords itself, over the window that the window system still calls active.
    rest = windows_of(others)
    around = active_of(rest) or ([] if front else rest)
    if not front and len(SILENT) > known:
        raise TimeoutError("a window did not say whether it is in front")
    other, is_whole = focus_of(around)
    if wanted is None and other == "none" and not is_whole:
        raise TimeoutError("the windows did not say what has the focus")
    return other if other == "password" or not front else focus


def field_text(node, depth=0):
    """A rich editor reports one object-replacement character per paragraph: its text is in the children."""
    try:
        text = text_in(node)
    except TimeoutError:
        raise
    except Exception:
        text = ""
    if "\ufffc" not in text or depth > 6:
        return text
    return "\n".join(field_text(child, depth + 1) for child in children(node))


def field_value(wanted):
    if wanted is not None:
        pair = proven(wanted)
        pairs = [pair] if pair else []
    else:
        every = windows_of(applications())
        pairs = active_of(every) or every
        if SILENT:
            return None
    known = len(SILENT)
    deadline = time.monotonic() + FOCUS_SECONDS
    queue = [node for _, window in pairs for node in focused(window) or [window]]
    seen = 0
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        try:
            states = ask(node.get_state_set)
            if states.contains(Atspi.StateType.FOCUSED) and states.contains(Atspi.StateType.EDITABLE):
                text = field_text(node)
                return text if len(SILENT) == known else None
            queue += children(node)
        except TimeoutError:
            return None
        except Exception:
            continue
    return None


def doc_url(node, Atspi):
    """The address of a web document node, when the browser serves it."""
    try:
        return ask(node.get_attributes).get("DocURL", "")
    except Exception:
        return ""


def link_url(node):
    """The full address a link of a web page leads to; "" where the page gives none (a script behind role=link)."""
    try:
        address = ask(ask(node.get_hyperlink).get_uri, 0) or ""
    except Exception:
        return ""
    return address if address.startswith(("https://", "http://")) and len(address) <= MAX_URL_CHARS else ""


def omnibox_url(node, Atspi):
    """The text of the address bar (Chrome shows the address of the page in front, often without the scheme)."""
    try:
        text = text_in(node).strip()
    except Exception:
        return ""
    if not text or " " in text:
        return ""
    return text if "://" in text else "http://" + text


def browser_windows():
    deadline = time.monotonic() + MAX_SECONDS
    found = []
    for app in applications():
        try:
            if not any(word in (ask(app.get_name) or "").lower() for word in BROWSERS):
                continue
            for window in children(app):
                box = ask(window.get_extents, Atspi.CoordType.SCREEN)
                if box.width <= 0 or box.height <= 0:
                    continue
                active = has(window, Atspi.StateType.ACTIVE)
                url = ""
                queue = [window]
                seen = 0
                while queue and seen < 2500 and time.monotonic() < deadline:
                    node = queue.pop(0)
                    seen += 1
                    try:
                        if ask(node.get_role_name) == "document web":
                            url = doc_url(node, Atspi) or url
                        elif not url and (ask(node.get_name) or "").lower().startswith("address and search"):
                            url = omnibox_url(node, Atspi)
                            if url:
                                break
                        queue += children(node)
                    except Exception:
                        continue
                found.append({"title": title_of(window), "url": url, "x": box.x, "y": box.y, "width": box.width, "height": box.height, "active": active})
        except Exception:
            continue
    return {"windows": found}


def opens_menu(node):
    """An entry of a menu bar or of another menu; elsewhere (a web page) a menu is the list that has opened, not something to click."""
    parent = ask(node.get_parent)
    return bool(parent) and ask(parent.get_role) in (Atspi.Role.MENU_BAR, Atspi.Role.MENU)


def is_in_open_menu(node):
    """For a menu entry that shows: a menu bar always shows its own."""
    parent = ask(node.get_parent)
    return bool(parent) and ask(parent.get_role) != Atspi.Role.MENU_BAR


def is_browser(app):
    """A mail program shows a web document too, beside a list of its own that never closes."""
    return any(word in (ask(app.get_name) or "").lower() for word in BROWSERS)


def is_in_page(node):
    """Whether a web page holds the node. The browser's own lists (earlier entries, addresses) are outside: they open over the page."""
    for _ in range(MAX_DEPTH):
        node = ask(node.get_parent)
        if not node:
            return False
        if ask(node.get_role) == Atspi.Role.DOCUMENT_WEB:
            return True
    return True


def is_plain_field(node):
    """A box to write in that says nothing else of itself, as the reply boxes of some sites: the outermost part, not each line in it."""
    if not has(node, Atspi.StateType.EDITABLE):
        return False
    parent = ask(node.get_parent)
    return not parent or not has(parent, Atspi.StateType.EDITABLE)


def read_page(title=None, wanted=None):
    if title is not None:
        pair = next((pair for pair in windows_of(applications()) if title_of(pair[1]) == title), None)
        note = UNANSWERED.replace("in front ", "") if SILENT else "No window has this title."
    else:
        pair, note = in_front(wanted)
    if not pair:
        return {"note": note}
    app, window = pair
    known = len(SILENT)
    deadline = time.monotonic() + MAX_SECONDS
    is_placeless = has_wrong_places(app)
    has_own_lists = is_browser(app)
    if len(SILENT) > known:
        return {"note": UNANSWERED}
    title = title_of(window)
    controls = []
    texts = []
    seen = 0
    url = ""
    is_web = has_list = False
    queue = [window]
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        try:
            role = ask(node.get_role)
            name = role.value_nick.upper().replace("-", "_") if hasattr(role, "value_nick") else ""
            label = (ask(node.get_name) or "").strip()
            if DEBUG and label:
                sys.stderr.write("%s|%s|showing=%s visible=%s\n" % (name, label[:30], has(node, Atspi.StateType.SHOWING), has(node, Atspi.StateType.VISIBLE)))
            visible = has(node, Atspi.StateType.SHOWING) and has(node, Atspi.StateType.VISIBLE)
            if name == "MENU" and not opens_menu(node):
                name = ""
            if name in ("HEADING", "PARAGRAPH", "STATIC", "LABEL", "LIST_ITEM", "TABLE_CELL", "SECTION") and visible and label:
                texts.append(label)
            if name not in ROLES and name != "DOCUMENT_WEB" and visible and is_plain_field(node):
                name = "ENTRY"
            if name in ROLES and visible and is_placeless:
                if label:
                    tag, kind = ROLES[name]
                    texts.append("[%s] %s%s" % (kind or tag, label[:120], " (on)" if has(node, Atspi.StateType.CHECKED) else ""))
            elif name in ROLES and visible and len(controls) < MAX_CONTROLS:
                tag, kind = ROLES[name]
                box = ask(node.get_extents, Atspi.CoordType.SCREEN)
                if box.width > 0 and box.height > 0:
                    item = {"tag": tag, "type": kind, "label": label[:120], "x": box.x + box.width // 2, "y": box.y + box.height // 2, "width": box.width, "height": box.height}
                    if name in ("CHECK_BOX", "RADIO_BUTTON", "TOGGLE_BUTTON"):
                        item["checked"] = has(node, Atspi.StateType.CHECKED)
                    # As a Mac says it: tidying walks a window's tabs only when it knows which one to come back to.
                    if name == "PAGE_TAB":
                        item["checked"] = has(node, Atspi.StateType.SELECTED)
                    if name == "LINK" and has_own_lists:
                        item["href"] = link_url(node)
                    if tag == "menuitem" and is_in_open_menu(node):
                        item["inMenu"] = True
                    controls.append(item)
                    # A list is met before its entries.
                    if has_own_lists and (name == "LIST_BOX" or (has_list and tag in LIST_ENTRIES)) and not is_in_page(node):
                        has_list = item["inBrowserList"] = True
            elif name == "DOCUMENT_WEB":
                is_web = True
                url = url or doc_url(node, Atspi)
            if not url and label.lower().startswith("address and search") and name in ("ENTRY", "TEXT", "EDITBAR"):
                url = omnibox_url(node, Atspi)
            queue += children(node)
        except Exception:
            continue
    controls.sort(key=lambda item: (item["y"] // 12, item["x"]))
    result = {"title": title, "url": url, "text": "\n".join(dict.fromkeys(texts))[:MAX_TEXT_CHARS], "controls": controls}
    if is_web and has_list:
        result["hasOpenList"] = True
    if is_placeless:
        result["note"] = NO_PLACES
        result["withoutPlaces"] = True
    elif queue or len(SILENT) > known or len(controls) >= MAX_CONTROLS:
        result["note"] = "This window was only partly read: what is missing here may still be on a screenshot."
        result["isPartial"] = True
    elif not controls and not texts:
        result["note"] = "The page exposes no accessibility tree (Chrome starts it only with accessibility on): use screenshots."
    return result


ONE_LINE = ("button", "input", "select", "menuitem", "tab", "listitem", "option", "listbox")
MAX_DOCUMENT_CHARS = 200000
MAX_DOCUMENT_NODES = 60000
BATCH = 500
# What was read is checked once more, also when the time of the page is over.
CHECK_SECONDS = 2.0
LETTER = re.compile(r"[^\W\d_]")


def web_document(window, deadline):
    """-> (page, tabs): the web document that shows, and how many tabs the window itself has (None when not all of it was seen).
    Nothing inside a page is looked at: a page has tabs and documents of its own."""
    queue, page, tabs = [window], None, 0
    while queue:
        if time.monotonic() > deadline:
            return page, None
        node = queue.pop(0)
        role = ask(node.get_role)
        if role == Atspi.Role.DOCUMENT_WEB:
            page = page or (node if has(node, Atspi.StateType.SHOWING) else None)
            continue
        tabs += role == Atspi.Role.PAGE_TAB
        queue += children(node)
    return page, tabs


def screen_box(node):
    box = ask(node.get_extents, Atspi.CoordType.SCREEN)
    return box.x, box.y, box.width, box.height


class OutOfRoom(Exception):
    pass


class Document:
    """A web page from its first line to its last, also what is scrolled out of view, in the order of the page and with what comes
    twice. Each line says what it is, so that words a person wrote are never taken for a button of the site.
    is_truncated: the end is missing, and what comes before is whole. has_gap: something is missing somewhere.
    box: where a button is on the screen, only while it shows: the same words can be on many buttons of a page.
    dialogs: how many windows the page has opened over itself. Their lines and fields say inDialog, the others belong to the page behind."""

    def __init__(self, deadline, place=None):
        self.deadline = deadline
        self.place = place or screen_box
        self.lines, self.links, self.fields = [], [], []
        self.parts = []
        self.seen = self.size = 0
        self.dialogs = self.in_dialog = 0
        self.is_truncated = self.has_gap = False

    def read(self, page):
        try:
            self.walk(page)
        except OutOfRoom:
            self.is_truncated = True
        self.end_line()

    def end_line(self, kind="text", box=None):
        text = " ".join("".join(self.parts).split())
        if text:
            self.lines.append({"text": text, "kind": kind, **({"box": box} if box else {}), **self.mark()})
            self.size += len(text)
        self.parts = []

    def mark(self):
        return {"inDialog": True} if self.in_dialog else {}

    def add(self, text):
        for index, part in enumerate(text.split("\n")):
            if index:
                self.end_line()
            self.parts.append(part)

    def alone(self, text, kind, box=None):
        self.end_line()
        self.parts.append(text)
        self.end_line(kind, box)

    def box_of(self, node, states):
        if not states.contains(Atspi.StateType.SHOWING):
            return None
        x, y, width, height = self.place(node)
        return {"x": x, "y": y, "width": width, "height": height} if width > 0 and height > 0 else None

    def place_in_dialog(self, node, states):
        box = self.box_of(node, states) if self.in_dialog else None
        return {"box": box} if box else {}

    def inside(self, node, count, depth, is_inline):
        """The children a few at a time, each read before the next ones are asked for: a list of thousands takes longer than the
        page has, and what comes before the cut is whole."""
        start, last = 0, None
        while start < count:
            taken = []
            try:
                for index in range(start, min(start + BATCH, count)):
                    if time.monotonic() > self.deadline:
                        raise OutOfRoom
                    taken.append(ask(node.get_child_at_index, index))
                for child in taken:
                    if child:
                        self.walk(child, depth + 1, is_inline)
            finally:
                count = self.still(node, start - 1 if start else 0, ([last] if start else []) + taken)
            start, last = start + len(taken), taken[-1]

    def still(self, node, start, taken):
        """The same children at the same places once they are read, or something may have been skipped, or gone before it was read: an
        element that is gone answers as an empty one does. -> how many there are by now: those pushed behind the last are read too."""
        try:
            if time.monotonic() > self.deadline + CHECK_SECONDS:
                raise TimeoutError
            fresh = getattr(node, "clear_cache_single", None)
            if fresh:
                fresh()
            for index, child in enumerate(taken, start):
                if not child or ask(node.get_child_at_index, index) != child:
                    self.has_gap = True
                    break
            return ask(node.get_child_count)
        except Exception:
            self.has_gap = True
            return 0

    def holds_box(self, node, depth=0):
        """Whether a person can write inside: the browser then names the element with what they wrote, sent or not."""
        if time.monotonic() > self.deadline:
            raise OutOfRoom
        for child in children(node):
            if depth > MAX_DEPTH or ask(child.get_state_set).contains(Atspi.StateType.EDITABLE) or self.holds_box(child, depth + 1):
                return True
        return False

    def walk(self, node, depth=0, is_inline=False):
        self.seen += 1
        if self.seen > MAX_DOCUMENT_NODES or self.size > MAX_DOCUMENT_CHARS or time.monotonic() > self.deadline:
            raise OutOfRoom
        if depth > MAX_DEPTH:
            self.has_gap = True
            return
        try:
            self.take(node, depth, is_inline)
        except OutOfRoom:
            raise
        except Exception:
            self.has_gap = True

    def take(self, node, depth, is_inline):
        states = ask(node.get_state_set)
        if not states.contains(Atspi.StateType.VISIBLE):
            return
        name = ask(node.get_role).value_nick.upper().replace("-", "_")
        label = ask(node.get_name) or ""
        tag, kind = ROLES.get(name, ("", ""))
        if states.contains(Atspi.StateType.EDITABLE) or kind in ("text", "password"):
            # What it holds is never told: only whether it holds something, null when nobody can know.
            held = text_in(node).strip()
            # Not a box by its role: a title or a button that can be written in is named with what it holds.
            if held and kind not in ("text", "password"):
                label = "" if " ".join(held.split()) in " ".join(label.split()) else label
            self.fields.append({"label": label[:120], "isFilled": None if kind == "password" else bool(held), **self.mark(), **self.place_in_dialog(node, states)})
            self.alone(label, "field")
            return
        if label and (tag == "a" or tag in ONE_LINE) and self.holds_box(node):
            # Read part by part instead: its own words, and the box as a box.
            if tag == "a":
                self.links.append({"label": "", "href": link_url(node)})
            label = tag = ""
        if tag == "a":
            text = label.strip()
            self.links.append({"label": text[:120], "href": link_url(node)})
            if is_inline:
                self.add(text)
            else:
                self.alone(text, "link")
            return
        if tag in ONE_LINE:
            self.alone(label.strip() or text_in(node).replace("\ufffc", " "), "button" if tag == "button" else tag, self.box_of(node, states) if tag == "button" else None)
            # An entry of a list can hold a whole comment.
            if tag != "listitem":
                return
        count = ask(node.get_child_count)
        if count <= 0:
            self.add(text_in(node) if name == "STATIC" else label)
            return
        is_block = name != "STATIC"
        if is_block:
            self.end_line()
            # A link among words belongs to their line; beside a date or other links it stands alone.
            is_inline = bool(LETTER.search(self.words(node)))
        is_dialog = name == "DIALOG" and states.contains(Atspi.StateType.SHOWING)
        self.dialogs += is_dialog
        self.in_dialog += is_dialog
        try:
            self.inside(node, count, depth, is_inline)
            if is_block:
                self.end_line()
        finally:
            self.in_dialog -= is_dialog

    def words(self, node):
        try:
            return text_in(node)
        except TimeoutError:
            raise
        except Exception:
            return ""  # it has no text of its own


def address_of(page):
    """The page's own word for its address (Chrome, then Firefox): the address bar can hold what somebody is typing."""
    return ask(page.get_document_attribute_value, "URI") or ask(page.get_document_attribute_value, "DocURL") or ""


def document_in(window, place=None):
    known = len(SILENT)
    deadline = time.monotonic() + DOCUMENT_SECONDS
    try:
        page, tabs = web_document(window, deadline)
        url = address_of(page) if page else ""
        if not url:
            return {"note": "The window in front shows no web page that can be read.", "hasGap": True}
        document = Document(deadline, place)
        document.read(page)
        # A page that went elsewhere meanwhile was read in two halves.
        has_gap = document.has_gap or address_of(page) != url or len(SILENT) > known
    except Exception:
        return {"note": UNANSWERED, "hasGap": True}
    return {"title": title_of(window), "url": url, "lines": document.lines, "links": document.links, "fields": document.fields, "dialogs": document.dialogs, "tabs": tabs, "isTruncated": document.is_truncated, "hasGap": has_gap}


def read_document(wanted=None):
    """The whole web page of the window in front."""
    pair, note = in_front(wanted)
    return document_in(pair[1]) if pair else {"note": note, "hasGap": True}


def run(mode="front", *args):
    if mode == "windows":
        return browser_windows()
    if mode == "read":
        return read_page(title=args[0])
    if mode == "value":
        return {"value": value_at(int(args[0]), int(args[1]), json.loads(args[2]))}
    wanted = json.loads(args[0]) if args else None
    if mode == "field":
        return {"value": field_value(wanted)}
    if mode == "document":
        return read_document(wanted)
    if mode == "password":
        return {"focus": password_focus(wanted)}
    return read_page(wanted=wanted)


# Without the accessibility service nothing can be found out, and nothing will be on a later try either.
MISSING = {"windows": {"windows": []}, "value": {"value": ""}, "field": {"value": None}, "password": {"focus": "none"}}

if __name__ == "__main__":
    if Atspi:
        connect()
        print(json.dumps(run(*sys.argv[1:])))
    else:
        print(json.dumps(MISSING.get("".join(sys.argv[1:2]), {"note": "The accessibility service is not available on this computer: use screenshots."})))
    sys.stdout.flush()
