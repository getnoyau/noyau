"""Wayland screen helper of the Noyau screen driver. One process per driver: it holds the portal session (one consent,
restore token on disk), the PipeWire capture and the shell extension connection, and answers JSON lines on stdin.
Replies: one JSON line; a capture reply says "bytes": N and N raw bytes follow the line. Events: {"event": "input", "kind": ...}."""
import collections, json, os, secrets, stat, subprocess, sys, threading, time
import gi
gi.require_version("Gio", "2.0")
gi.require_version("Gst", "1.0")
from gi.repository import Gio, GLib, Gst

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from portal import PortalSession

HERE = os.path.dirname(os.path.abspath(__file__))
# The extension answers on the shell's own bus name: another program cannot take a name to pass for it.
SHELL_BUS = "org.gnome.Shell"
SHELL = "org.noyau.ScreenControl"
SHELL_PATH = "/org/noyau/ScreenControl"
SHELL_OPEN_S, TICKET_TRY_S = 8.0, 2.0  # patience of open(), then of one ticket
NO_REPLY = ("org.freedesktop.DBus.Error.NoReply", "org.freedesktop.DBus.Error.Timeout", "org.freedesktop.DBus.Error.TimedOut")
EXTENSION_MIN = 6  # 3 and older say too late that the screen is locked, 4 does not hear the keys typed in a window, 5 does not see a choice to shut down
NOT_ADMITTED = ("org.noyau.ScreenControl.Error.AccessDenied", "org.freedesktop.DBus.Error.UnknownMethod", "org.freedesktop.DBus.Error.UnknownObject")
OWN_EVENT_WINDOW = 0.15   # the shell reports our input (and what it adds, like Shift) within a few ms; later ones are somebody else's
OWN_INPUT_SEEN_S = 0.06   # the shell has then handled this helper's last key or click
CONTROL, SHIFT, LETTER_V = 0xffe3, 0xffe1, 0x76
DEVICES_READY_S = 0.2
EDGE_PX, EDGE_STEP_PX = 1, 60
MOVE_ATTEMPTS = 3
ARRIVAL_WAIT_S = 0.06
IN_WINDOW = "window:"  # as in extension.js: used in a window, the device is not known but the pointer's place is
BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112}  # linux input codes
INTERPRETERS = ("python", "gjs", "node", "java", "perl", "ruby", "bwrap")  # their name says nothing of the application
# They wait for an application, up to 14 s, and touch nothing: a button released meanwhile must not wait behind them.
SLOW_READS = ("password", "asked", "page", "document", "browsers", "readpage", "value", "field", "lacking", "power")
# What they read of the screen is checked like a picture: after the read, before it is given.
READS = ("windows", "field", "password", "asked", "page", "document", "browsers", "readpage", "value", "power")
SHARING_ENDED = "The screen sharing was stopped in GNOME, by the person or because the screen went away: nothing was done. Do not start it again by yourself, run ask."
SCREEN_LOCKED = "The screen is locked: nothing was done. Ask the person to unlock it, then try again."
LOCK_KNOWN_S, LOCK_COMING_S = 1.0, 3.0   # to hear that the lock screen comes, then that the screen is locked
LOCK_RECENT_S = 5.0
STDOUT = sys.stdout.buffer
OUT_LOCK = threading.Lock()


class ForAgent(RuntimeError):
    """An error whose sentence tells the agent what to do: the core passes it on as it is."""


def send(obj, blob=None):
    line = (json.dumps(obj, separators=(",", ":")) + "\n").encode()
    with OUT_LOCK:
        STDOUT.write(line)
        if blob is not None:
            STDOUT.write(blob)
        STDOUT.flush()


def with_program_names(windows):
    """GNOME applications name themselves by id under Wayland (org.gnome.Settings, org.gnome.Terminal). The rules on terminals
    and settings know programs (gnome-control-center, gnome-terminal-server): "app" is the program, "appId" keeps the id."""
    for window in windows:
        if "." not in window["app"]:
            continue
        window["appId"] = window["app"]
        try:
            program = os.path.basename(os.readlink(f"/proc/{int(window['pid'])}/exe")).removesuffix(" (deleted)")
        except (OSError, KeyError, ValueError):
            continue
        if program and not program.startswith(INTERPRETERS):
            window["app"] = program
    return windows


class Helper:
    def __init__(self):
        Gst.init(None)
        self.token_file = os.environ.get("NOYAU_WAYLAND_TOKEN") or os.path.join(
            os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "noyau", "wayland-screen.json")
        self.portal = None
        self.node = None
        self.size = (0, 0)
        self.origin = (0, 0)
        self.frame = None
        self.frame_lock = threading.Lock()
        self.frame_event = threading.Event()
        self.pipeline = None
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.shell_lock = threading.Lock()
        self.end_lock = threading.Lock()
        self.has_ended = False
        self.why_ended = threading.Event()  # set once it is known: the lock screen, or a stop
        self.ended_by_lock = False
        self.locking_at = self.share_ended_at = float("-inf")
        self.last_own = {"motion": 0.0, "key": 0.0, "button": 0.0}
        self.warped_at = 0.0
        self.own_places = collections.deque(maxlen=64)  # (when, x, y) of this helper's motions
        self.held_keys, self.held_buttons = set(), set()

    # ---------- start ----------
    def open(self, timeout=120):
        # Before the sharing request: without the extension nobody could say which window is in front, nor hear the person.
        is_open = self._open_shell(SHELL_OPEN_S)
        if not is_open:
            try:
                is_locked = self.locked()
            except GLib.Error:  # refused in any case: this only chooses the sentence
                is_locked = False
            if is_locked:
                raise ForAgent(SCREEN_LOCKED)
            raise RuntimeError("silent-extension" if is_open is None else "no-extension")
        self.portal = PortalSession(self.token_file, self._on_sharing_ended)
        res = self.portal.start(timeout)
        streams = res.get("streams") or []
        if not streams or not (res.get("devices", 0) & 3):
            raise RuntimeError("The desktop did not share the screen with keyboard and mouse control: accept the sharing request once.")
        node, props = sorted(streams, key=lambda s: tuple(s[1].get("position", (0, 0))))[0]
        self.node = node
        self.origin = tuple(props.get("position", (0, 0)))
        self.size = tuple(props.get("size", (0, 0)))
        self._start_capture(node)
        # Only now: the click that accepts the sharing request is not the person taking the mouse back.
        self.bus.signal_subscribe(SHELL_BUS, SHELL, "Input", SHELL_PATH, None, Gio.DBusSignalFlags.NONE, self._on_input)
        if not self.frame_event.wait(10):
            raise RuntimeError("The desktop shares its screen but sends no picture.")
        # GNOME creates the virtual keyboard and mouse at their first event, and applications miss what comes right after:
        # a Shift on its own writes nothing, and the pointer is sent to where it already is.
        self.keysym(SHIFT, True)
        self.keysym(SHIFT, False)
        self.wake_pointer()
        time.sleep(DEVICES_READY_S)
        w, h = self.frame[1], self.frame[2]
        if not self.size[0]:
            self.size = (w, h)
        return {"widthPx": self.size[0], "heightPx": self.size[1]}

    def _start_capture(self, node):
        fd = self.portal.open_pipewire_remote()
        self.pw_fd = fd
        desc = (f"pipewiresrc fd={fd.get_fd() if hasattr(fd, 'get_fd') else fd} path={node} always-copy=true ! videoconvert ! "
                "video/x-raw,format=BGRx ! appsink name=sink emit-signals=true max-buffers=1 drop=true sync=false")
        self.pipeline = Gst.parse_launch(desc)
        sink = self.pipeline.get_by_name("sink")
        sink.connect("new-sample", self._on_sample)
        self.pipeline.set_state(Gst.State.PLAYING)
        self.loop = GLib.MainLoop()
        threading.Thread(target=self.loop.run, daemon=True).start()

    def _on_sharing_ended(self):
        """GNOME ends the sharing for its own "stop sharing" button, a stop like the shortcut, and at each lock of the screen,
        which is none: the driver then opens a new session after the unlock. The last picture must not pass for the screen."""
        with self.end_lock:
            if self.has_ended:
                return
            self.has_ended = True
        threading.Thread(target=self._find_why_ended, daemon=True).start()

    def _find_why_ended(self):
        self.ended_by_lock = self._is_lock()
        self.why_ended.set()
        send({"event": "locked", "message": SCREEN_LOCKED} if self.ended_by_lock else {"event": "input", "kind": "stop"})
        self.portal.close()  # the end may have been found here before GNOME ended the sharing

    def assert_unlocked(self):
        """Right after a picture is taken and right before each input: GNOME's word that the sharing ended comes a moment after a
        lock. No answer from the extension is the end too: nobody could say any more that the screen is locked, or was stopped."""
        if not self.has_ended and not self.shell_call("IsLocked")[0]:
            return
        self._on_sharing_ended()
        self.refuse_after_end()

    def _is_lock(self):
        """Only with proof: the extension saw the lock screen come, and no sharing end just before it; then GNOME says that the
        screen is locked. Anything else is the person's stop."""
        began = time.monotonic()
        while self.locking_at < began - LOCK_RECENT_S and self.share_ended_at < began - LOCK_RECENT_S and time.monotonic() - began < LOCK_KNOWN_S:
            time.sleep(0.02)
        if self.locking_at < began - LOCK_RECENT_S or self.share_ended_at >= began - LOCK_RECENT_S:
            return False
        while time.monotonic() - began < LOCK_COMING_S:
            try:
                if self._screen_saver_active():
                    return self.share_ended_at < began - LOCK_RECENT_S
            except GLib.Error:
                return False
            time.sleep(0.05)
        return False

    def refuse_after_end(self):
        self.why_ended.wait(2 * LOCK_COMING_S)
        raise ForAgent(SCREEN_LOCKED if self.ended_by_lock else SHARING_ENDED)

    def _on_sample(self, sink):
        sample = sink.emit("pull-sample")
        caps = sample.get_caps().get_structure(0)
        width, height = caps.get_value("width"), caps.get_value("height")
        ok, info = sample.get_buffer().map(Gst.MapFlags.READ)
        if ok:
            data = bytes(info.data)
            sample.get_buffer().unmap(info)
            with self.frame_lock:
                self.frame = (data, width, height)
            self.frame_event.set()
        return Gst.FlowReturn.OK

    def _open_shell(self, patience_s=0):
        """True, False when the extension is missing or refuses, None when it is there but does not answer.
        Without patience, one ticket: a call in the middle of an action must not keep a button pressed for long."""
        with self.shell_lock:  # an accessibility read may need it at the same time as an action
            deadline = time.monotonic() + patience_s
            while True:
                is_open = self._redeem_ticket(max(TICKET_TRY_S, deadline - time.monotonic()))
                if is_open is not None or time.monotonic() >= deadline:
                    return is_open

    def _redeem_ticket(self, reply_s):
        """Hands the extension a one-use secret in a private file named after this process (README.md, "Security").
        None: the extension is on but did not react, turned on a moment ago or a busy shell. A shell that
        gives no reply at all has the call still waiting: it gets the whole patience, as a late one would use up the next ticket."""
        ticket = None
        try:
            bus_id = self.bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetId", None, None, Gio.DBusCallFlags.NONE, 1500, None).unpack()[0]
            folder = os.path.join(GLib.get_user_runtime_dir(), f"noyau-screen-{bus_id}")
            about = os.lstat(folder)  # the extension makes it: none means no extension
            if not stat.S_ISDIR(about.st_mode) or about.st_uid != os.getuid() or about.st_mode & 0o077:
                return False
            path = os.path.join(folder, str(os.getpid()))
            secret = secrets.token_hex(32)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            ticket = path
            with os.fdopen(fd, "w") as file:
                file.write(secret)
            self.bus.emit_signal(SHELL_BUS, SHELL_PATH, SHELL, "Knock", None)
            deadline = time.monotonic() + TICKET_TRY_S
            while True:
                try:
                    version = self._shell_send("Open", GLib.Variant("(s)", (secret,)), int(reply_s * 1000))[0]
                    if version < EXTENSION_MIN:
                        print(f"shell extension too old: {version}", file=sys.stderr, flush=True)
                    return version >= EXTENSION_MIN
                except GLib.Error as error:
                    if error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.TIMED_OUT) or Gio.DBusError.get_remote_error(error) in NO_REPLY:
                        print(f"the shell gave no reply: {error}", file=sys.stderr, flush=True)
                        return None
                    # The extension exports its object when it hears of the ticket, a moment after it is written.
                    if Gio.DBusError.get_remote_error(error) not in NOT_ADMITTED[1:]:
                        raise
                    if time.monotonic() >= deadline:
                        print(f"shell extension did not react to its ticket: {error}", file=sys.stderr, flush=True)
                        return None
                    time.sleep(0.03)
        except FileNotFoundError:
            return False
        except Exception as error:
            print(f"shell extension refused: {error}", file=sys.stderr, flush=True)
            return False
        finally:
            if ticket:
                try:
                    os.unlink(ticket)
                except FileNotFoundError:
                    pass

    # ---------- real input vs own input ----------
    def expect(self, kind):
        self.last_own[kind] = time.monotonic()

    def _is_own(self, kind):
        return time.monotonic() - self.last_own[kind] < OWN_EVENT_WINDOW

    def _is_own_in_window(self, kind, x, y):
        """No device name there. A motion is the person's when the pointer is not where this helper has just put it, even while
        it types or drags. The wheel comes as a key too: right after any input of this helper, a key is that input."""
        if kind == "motion":
            since = time.monotonic() - OWN_EVENT_WINDOW
            return any(at >= since and abs(x - own_x) <= 2 and abs(y - own_y) <= 2 for at, own_x, own_y in self.own_places)
        return any(self._is_own(own) for own in (self.last_own if kind == "key" else (kind,)))

    def _on_input(self, _c, _s, _p, _i, _sig, params):
        kind, device = params.unpack()
        if kind == "stop":
            # Always the person: the driver refuses to press that chord itself. No timing or device test here, it would lose
            # the shortcut while the agent types, or when the person is on a remote desktop (a virtual keyboard too).
            send({"event": "input", "kind": "stop"})
            return
        if kind in ("locking", "ended", "gone"):
            if kind == "locking":
                self.locking_at = time.monotonic()
            else:
                self.share_ended_at = time.monotonic()
            if kind != "ended":  # another application's sharing may have ended: GNOME says it when it is this one
                self._on_sharing_ended()
            return
        if device.startswith(IN_WINDOW) and self._is_own_in_window(kind, *map(int, device[len(IN_WINDOW):].split(","))):
            return
        if device.startswith("Virtual") and self._is_own(kind):
            return
        if kind == "motion" and time.monotonic() - self.warped_at < OWN_EVENT_WINDOW:
            return
        send({"event": "input", "kind": kind})

    # ---------- shell ----------
    def _shell_send(self, method, args=None, timeout_ms=3000):
        return self.bus.call_sync(SHELL_BUS, SHELL_PATH, SHELL, method, args, None, Gio.DBusCallFlags.NONE, timeout_ms, None).unpack()

    def shell_call(self, method, args=None):
        try:
            return self._shell_send(method, args)
        except GLib.Error as error:
            # The lock screen turned the extension off, or somebody did; turned on again, it knows nobody.
            if Gio.DBusError.get_remote_error(error) not in NOT_ADMITTED:
                raise
            self._on_sharing_ended()
            self.refuse_after_end()

    def windows(self):
        """Fails when the shell does not answer: an empty list would tell the core that no window needs its rules."""
        return with_program_names(json.loads(self.shell_call("Windows")[0]))

    def focus(self, wid):
        return bool(self.shell_call("Focus", GLib.Variant("(s)", (str(wid),)))[0])

    def banner(self, is_shown, name):
        """The shell draws it; an extension older than version 7 has none, and the call then fails."""
        self.shell_call("Banner", GLib.Variant("(bs)", (bool(is_shown), str(name))))

    def power_choice(self):
        """Whether GNOME itself shows a choice to shut down, restart or log out, once it has seen what was just pressed."""
        time.sleep(max(0.0, max(self.last_own["key"], self.last_own["button"]) + OWN_INPUT_SEEN_S - time.monotonic()))
        return bool(self.shell_call("PowerChoice")[0])

    def pointer(self):
        x, y, mask = self.shell_call("Pointer")
        return {"x": x, "y": y, "mask": mask}

    def locked(self):
        """GNOME turns extensions off on the lock screen: its own service answers then. Neither answers: the call fails."""
        try:
            return bool(self._shell_send("IsLocked")[0])
        except GLib.Error:
            return self._screen_saver_active()

    def _screen_saver_active(self):
        out = self.bus.call_sync("org.gnome.ScreenSaver", "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver", "GetActive", None, None, Gio.DBusCallFlags.NONE, 1500, None)
        return bool(out.unpack()[0])

    # ---------- input ----------
    def move(self, x, y):
        self._leave_edge(x, y)
        # A barrier (the edge between two screens) can stop one axis of a jump: check the arrival and send it again.
        for _ in range(MOVE_ATTEMPTS):
            self.expect("motion")
            self.own_places.append((time.monotonic(), x, y))
            self.portal.notify("NotifyPointerMotionAbsolute", self.node, float(x - self.origin[0]), float(y - self.origin[1]))
            if self._arrived(x, y):
                break

    def wake_pointer(self):
        at = self.pointer()
        self.expect("motion")
        self.own_places.append((time.monotonic(), at["x"], at["y"]))
        self.portal.notify("NotifyPointerMotionAbsolute", self.node, float(at["x"] - self.origin[0]), float(at["y"] - self.origin[1]))

    def _leave_edge(self, x, y):
        """GNOME's hot corner takes a jump that starts on it as a push: it opens the overview and keys go to its search."""
        at = self.pointer()
        left, top = at["x"] - self.origin[0], at["y"] - self.origin[1]
        if (left > EDGE_PX and top > EDGE_PX) or (x - self.origin[0] <= EDGE_PX and y - self.origin[1] <= EDGE_PX):
            return
        self.warped_at = time.monotonic()
        try:
            self.shell_call("Warp", GLib.Variant("(ii)", (int(at["x"] + (EDGE_STEP_PX if left <= EDGE_PX else 0)), int(at["y"] + (EDGE_STEP_PX if top <= EDGE_PX else 0)))))
        except Exception as error:
            print(f"warp failed: {error}", file=sys.stderr, flush=True)

    def _arrived(self, x, y):
        # The edge of the screen is one pixel before its size.
        goal_x = min(max(x, self.origin[0]), self.origin[0] + self.size[0] - 1)
        goal_y = min(max(y, self.origin[1]), self.origin[1] + self.size[1] - 1)
        deadline = time.monotonic() + ARRIVAL_WAIT_S
        while True:
            at = self.pointer()
            if abs(at["x"] - goal_x) <= 1 and abs(at["y"] - goal_y) <= 1:
                return True
            if time.monotonic() >= deadline:
                return False
            time.sleep(0.005)

    def button(self, name, down):
        self.expect("button")
        code = BUTTONS[name]
        self.portal.notify("NotifyPointerButton", code, 1 if down else 0)
        (self.held_buttons.add if down else self.held_buttons.discard)(name)

    def wheel(self, direction):
        self.expect("button")
        self.portal.notify("NotifyPointerAxisDiscrete", 0, -1 if direction == "up" else 1)

    def keysym(self, keysym, down):
        self.expect("key")
        self.portal.notify("NotifyKeyboardKeysym", int(keysym), 1 if down else 0)
        (self.held_keys.add if down else self.held_keys.discard)(int(keysym))

    def lacking(self, chars):
        """The characters (of those given) that no key of the current layout gives: GNOME drops them when sent as keys.
        Without GTK 4 to ask the layout, every character beyond ASCII counts as lacking (it is pasted instead)."""
        if not chars:
            return []
        code = ("import gi,sys\ngi.require_version('Gdk','4.0')\nfrom gi.repository import Gdk\nGdk.set_allowed_backends('wayland')\n"
                "d=Gdk.Display.open(None)\nprint(''.join(c for c in sys.argv[1] if not d.map_keyval(Gdk.unicode_to_keyval(ord(c)))[0]))")
        try:
            out = subprocess.run([sys.executable, "-I", "-W", "ignore", "-c", code, "".join(chars)], capture_output=True, timeout=5, text=True, env=os.environ)
            if out.returncode == 0:
                return list(out.stdout.strip("\n"))
        except Exception:
            pass
        return list(chars)

    def paste(self, text):
        """Pastes through the session's clipboard, then gives the person's text back."""
        if not self.portal.clipboard:
            raise RuntimeError("This desktop gives no clipboard to paste that text: type plain characters only.")
        try:
            previous = self.portal.read_clipboard()
        except Exception:
            previous = None
        self.portal.set_clipboard(text)
        time.sleep(0.05)
        for keysym, down in ((CONTROL, True), (LETTER_V, True), (LETTER_V, False), (CONTROL, False)):
            self.keysym(keysym, down)
            time.sleep(0.01)
        served = self.portal.clip_served.wait(1.5)
        time.sleep(0.1)
        if previous is None:
            self.portal.clear_clipboard()
        else:
            self.portal.set_clipboard(previous)
        if not served:
            raise RuntimeError("The application did not take the pasted text.")

    def release_all(self):
        for keysym in list(self.held_keys):
            self.keysym(keysym, False)
        for name in list(self.held_buttons):
            self.button(name, False)

    # ---------- capture ----------
    def capture(self, region):
        if self.pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR | Gst.MessageType.EOS):
            self._on_sharing_ended()
            self.refuse_after_end()
        with self.frame_lock:
            data, width, height = self.frame
        self.assert_unlocked()
        stride = len(data) // height
        if not region:
            return width, height, data if stride == width * 4 else b"".join(data[row * stride:row * stride + width * 4] for row in range(height))
        x = max(0, min(int(region["x"]), width - 1)); y = max(0, min(int(region["y"]), height - 1))
        w = max(1, min(int(region["width"]), width - x)); h = max(1, min(int(region["height"]), height - y))
        rows = [data[(y + row) * stride + x * 4:(y + row) * stride + (x + w) * 4] for row in range(h)]
        return w, h, b"".join(rows)

    # ---------- accessibility ----------
    def reader(self, *args, timeout=14):
        payload = json.dumps(self.windows())
        out = subprocess.run([sys.executable, "-I", "-W", "ignore", os.path.join(HERE, "reader.py"), *args], capture_output=True, timeout=timeout, text=True,
                             env={**os.environ, "NOYAU_SHELL_WINDOWS": payload})
        if not out.stdout.strip():
            raise RuntimeError("The accessibility reader failed: " + (out.stderr.strip().splitlines() or ["no output"])[-1][:300])
        return out.stdout

    def field_value(self):
        out = subprocess.run([sys.executable, "-I", "-W", "ignore", os.path.join(HERE, "..", "page-reader.py"), "field"], capture_output=True, timeout=4, text=True)
        return out.stdout

    def close(self):
        try:
            self.release_all()
        except Exception:
            pass
        if self.pipeline:
            self.pipeline.set_state(Gst.State.NULL)
        if self.portal:
            self.portal.close()


def handle(helper, req):
    op = req["op"]
    if op in ("move", "button", "wheel", "keys", "paste") and req.get("down") is not False:  # a release always goes through
        helper.assert_unlocked()
    if op == "open":
        return helper.open(req.get("timeout", 120))
    if op == "size":
        return {"widthPx": helper.size[0], "heightPx": helper.size[1]}
    if op == "locked":
        helper.assert_unlocked()
        return {"locked": False}
    if op == "pointer":
        return helper.pointer()
    if op == "move":
        helper.move(req["x"], req["y"]); return {}
    if op == "button":
        helper.button(req["name"], req["down"]); return {}
    if op == "wheel":
        helper.wheel(req["direction"]); return {}
    if op == "keys":  # [[keysym, down], ...] in order
        for keysym, down, *pause in req["events"]:
            if helper.has_ended:
                helper.refuse_after_end()
            helper.keysym(keysym, down)
            time.sleep(pause[0] if pause else req.get("gap", 0))
        return {}
    if op == "lacking":
        return {"chars": helper.lacking(req["chars"])}
    if op == "paste":
        helper.paste(req["text"]); return {}
    if op == "banner":
        helper.banner(req["show"], req.get("name", "")); return {}
    if op == "release":
        helper.release_all(); return {}
    if op == "windows":
        return {"windows": helper.windows()}
    if op == "power":
        return {"power": helper.power_choice()}
    if op == "focus":
        return {"isOpen": helper.focus(req["window"])}  # not "ok", which says whether the call worked
    if op == "field":
        return {"text": helper.field_value()}
    if op in ("password", "asked", "page", "document", "browsers", "readpage", "value"):
        args = {"password": lambda: ["password"], "asked": lambda: ["asked"], "page": lambda: [], "document": lambda: ["document"], "browsers": lambda: ["windows"],
                "readpage": lambda: ["read", str(req.get("title", ""))], "value": lambda: ["value", str(int(req["x"])), str(int(req["y"]))]}[op]()
        return {"text": helper.reader(*args)}
    raise RuntimeError(f"Unknown operation {op}")


def answer(helper, req):
    try:
        if helper.has_ended and req["op"] != "release":
            helper.refuse_after_end()
        if req["op"] == "capture":
            width, height, data = helper.capture(req.get("region"))
            send({"id": req["id"], "ok": True, "widthPx": width, "heightPx": height, "bytes": len(data)}, data)
        else:
            reply = handle(helper, req)
            if req["op"] in READS:
                helper.assert_unlocked()
            send({"id": req["id"], "ok": True, **reply})
    except Exception as error:  # the message is what the agent reads
        send({"id": req["id"], "ok": False, "error": str(error), **({"isForAgent": True} if isinstance(error, ForAgent) else {})})


def main():
    helper = Helper()
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        req = json.loads(raw)
        if req["op"] == "close":
            break
        if req["op"] in SLOW_READS:
            threading.Thread(target=answer, args=(helper, req), daemon=True).start()
        else:
            answer(helper, req)
    helper.close()


if __name__ == "__main__":
    main()
