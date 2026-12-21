"""Prints the text of the focused editable field as JSON ({"value": "..."}), or {"value": null} when no application says.
Reads the desktop's accessibility tree (AT-SPI); nothing is changed."""
import json
import sys
import time

MAX_SECONDS = 2.0
MAX_NODES = 6000


def main():
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
    except (ImportError, ValueError):
        return None
    Atspi.init()
    deadline = time.monotonic() + MAX_SECONDS
    desktop = Atspi.get_desktop(0)
    queue = []
    for index in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(index)
            queue += [app.get_child_at_index(item) for item in range(app.get_child_count())]
        except Exception:
            continue
    seen = 0
    while queue and seen < MAX_NODES and time.monotonic() < deadline:
        node = queue.pop(0)
        seen += 1
        try:
            states = node.get_state_set()
            if states.contains(Atspi.StateType.FOCUSED) and states.contains(Atspi.StateType.EDITABLE):
                return Atspi.Text.get_text(node, 0, Atspi.Text.get_character_count(node))
            queue += [node.get_child_at_index(item) for item in range(node.get_child_count())]
        except Exception:
            continue
    return None


if __name__ == "__main__":
    print(json.dumps({"value": main()}))
