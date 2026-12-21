"""Prints "password" when the focused field hides what is typed, "other" when it does not, "unknown" when no
application says so. Reads the desktop's accessibility tree (AT-SPI); nothing is changed and no text is read."""
import sys
import time

MAX_SECONDS = 1.0
MAX_NODES = 4000


def main():
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
    except (ImportError, ValueError):
        return "unknown"
    Atspi.init()
    deadline = time.monotonic() + MAX_SECONDS
    desktop = Atspi.get_desktop(0)
    windows = []
    for index in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(index)
            windows += [app.get_child_at_index(item) for item in range(app.get_child_count())]
        except Exception:
            continue

    def has(node, state):
        try:
            return node.get_state_set().contains(state)
        except Exception:
            return False

    windows = [window for window in windows if window]
    active = [window for window in windows if has(window, Atspi.StateType.ACTIVE)]
    # Breadth first: dialogs are shallow, and a huge page must not hide them.
    queue = active or windows
    seen = 0
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        try:
            if has(node, Atspi.StateType.FOCUSED):
                if node.get_role() == Atspi.Role.PASSWORD_TEXT:
                    return "password"
                if node.get_child_count() == 0:
                    return "other"
            queue += [child for child in (node.get_child_at_index(item) for item in range(node.get_child_count())) if child]
        except Exception:
            continue
    return "unknown"


if __name__ == "__main__":
    print(main())
    sys.stdout.flush()
