# Linux Wayland driver (GNOME)

- `helper.py`, `portal.py`: one portal session (screen, mouse, keyboard, clipboard), accepted once by the person.
- `reader.py`: the accessibility tree (AT-SPI).
- `extension/`: GNOME Shell extension for what GNOME gives no client: window places, focus, pointer, the person's own input.
  Without it `open()` refuses, before any sharing request: nobody could say which window is in front (the rules on terminals,
  settings and payments need it), nor hear the person take the mouse back or press the stop shortcut.
- `install-extension.sh`: installs it, see below.
- Tests on a real GNOME run on a throwaway desktop, only when asked:
  `NOYAU_REAL_GNOME=1 node --test apps/server/screen-control/drivers/linux-wayland.test.js`. That desktop and the script that
  accepts its sharing request are in `scripts/computer-bench/linux-wayland/`; the script is not published and refuses to run
  on a person's session.

## Installing the extension

```bash
bash apps/server/screen-control/drivers/wayland/install-extension.sh
```

Run it as the user of the desktop, then log out and back in once: GNOME finds new extensions at login only. It copies the
extension to `~/.local/share/gnome-shell/extensions/` and adds it to the enabled ones; run it again, and log in again, to
update. Noyau never runs it by itself: `open()` gives the person this command. To remove it:
`gnome-extensions uninstall noyau-screen@getnoyau`.

The banner that says an agent is controlling the computer needs version 7 of the extension: with an older one, screen control
works and no banner shows. Install it again and log in again to get it.

## Limits

- GTK 4 applications (most of GNOME) report wrong places for their controls: `readPage()` lists those controls in `text`,
  without a place, and its `note` sends the agent to the screenshot. Chrome reports right ones.
- Using several monitors under Wayland is not proven yet: the agent sees and uses only one, the top left one of those you share.
- Applications installed as snaps have not been tested under Wayland yet.
- Menus and tooltips are not in `windows()`: a click on an open menu is judged by the window below it, normally its own
  application.
- `readPage()` gives no place for what an open menu or bubble of a GTK 3 application or of Chrome itself holds: it is a surface of its
  own, and both places the application gives are wrong. Its entries are in `text` with a `note`, and an open menu sets `isPartial`.
  The menus of a web page keep their places. The true place is known to the shell only: giving it needs a new extension version.
- `isPasswordFocused()` fails when the front window answers partly or too slowly, and says `false` for an application that
  exposes no accessibility tree at all: nothing can tell there.

## Security

`windows()`, `isLocked()` and `isPasswordFocused()` fail when they could not find out; they never answer "nothing" instead.
GNOME's own "stop sharing" button (top bar) counts as that stop too: every call then fails, the last picture included.
GNOME also ends the sharing when the screen locks. That is no stop, but only with proof: the extension saw the lock screen come
and no request to stop before it, then GNOME says that the screen is locked. Then `isLocked()` says so, the other calls fail,
and the first call after the unlock opens a new session, without a new request while the restore token is valid. While locked, the driver tries again every 2 s at most and answers the
calls in between by itself. If GNOME asks the person again and they refuse, that is their stop: they are not asked twice.
The person has just typed their password then, and what they did before the new session was not heard: inputs are
refused, never delayed, until 1.5 s have passed without mouse or keyboard, so that the core makes all its checks again.
Closing the session meanwhile ends the helper, and GNOME takes its request away.
Anything else is the person's stop: the button then the lock at once, a sharing that ends while the session is unlocked, an
extension that was turned off, reloaded or is of an older version. The end of the sharing alone does not tell: GNOME closes it at
once for a lock and a moment later for its button, so the extension reports the button's request itself (`handle.stop()`).
GNOME's word reaches the driver a moment after the lock. So the extension is asked whether the session is unlocked after each
picture or text is taken, before it is given, and before each input; without a yes, the picture is dropped and nothing is pressed.
What the person does in a window, X11 and full screen ones included, goes straight to that window, not through the shell's stage.
GNOME's idle time tells the extension that something was used, and the pointer whether it was a motion or a button; anything else
(key, wheel, touch) counts as a key. It says no more than that. A motion is the person's when the pointer is not where the agent has
just put it, even while the agent types or drags. A key within 150 ms of an input of the agent is taken for the agent's. So
its typing pauses 250 ms every 20 characters or every second, whichever comes first, and the core checks who has the screen before the next one; GNOME's
"last device changed" also tells a key of a real keyboard between two of the agent's. That signal is not certain when both fall in
the same instant: a single short tap can be missed, a held or repeated key is heard at the next pause. The sure ways to stop the
agent are the mouse, the button of the top bar and Ctrl+Alt+Escape.
Locking with the keyboard is an input too: the person then has the screen. If the extension cannot listen, `open()` refuses.
Extensions older than version 5 do not hear this, and version 5 does not see a choice to shut down (below): `open()` refuses them
like a missing one, and says how to update. A driver from before the `Knock` signal gets no answer from version 5 and says so.

`powerChoice()` says that GNOME itself shows a choice to shut down, restart or log out: the end of session dialog, the power menu
of the quick settings, or such a result in the search of the overview; and before a chord is pressed, that the person's settings
give it to one of these (`power-shortcuts.js`). A command typed in a terminal or in the Alt+F2 dialog is no choice on the screen.
A custom shortcut that runs a command (`custom-keybindings`) is not seen either. The extension reads the shell's own objects and ids (`power.js`), never a translated name. A search still running after 1 s counts as yes, and a surface
that cannot be read makes the call fail. It does not see a menu that another extension adds to the top bar.
Ctrl+Alt+Escape always counts as the person's, even while the agent types: the driver refuses to press it itself.

What the extension can do: read window titles and places, focus a window, read and move the pointer, say that the person
used the mouse or the keyboard (the kind of event, never which key), that a sharing ended, that the lock screen comes or that it is being turned off itself, and take Ctrl+Alt+Escape as the stop shortcut.

| Rule | How |
|---|---|
| Nothing exists while screen control is off | The D-Bus object is exported when a ticket is there and a `Knock` signal says so (without a ticket the signal does nothing), and withdrawn when the last client leaves (or after 10 s without one). The input listener and the stop shortcut follow the clients. |
| Denied by default | Every method but `Open` is refused with `AccessDenied` unless the caller's unique bus name was admitted. |
| One-use secret | The helper writes 256 random bits to `$XDG_RUNTIME_DIR/noyau-screen-<bus id>/<its pid>` (mode 0600, folder 0700) and passes them to `Open`. The ticket is deleted at the first attempt, right or wrong. |
| Bound to the process | The bus daemon gives the caller's process id; only the ticket of that id counts, so a secret read by another process is useless to it. |
| No broadcast | Input events are sent to each client's unique name, not to the whole session. |
| No name to steal | The object lives on the shell's own connection (`org.gnome.Shell`): another program cannot pass for the extension. |

Limit: an unsandboxed program of the same Unix user can write a ticket of its own, as it can read that user's files, watch
their session bus or read the portal's restore token (`~/.local/state/noyau/wayland-screen.json`). Linux does not separate
programs of one user. The rules stop programs that call or listen without imitating the driver, and those that cannot
write to the runtime folder (Flatpak and Snap applications).

`linux-wayland.test.js` checks the refusals on a real GNOME Shell.
