"""Portal session: RemoteDesktop + ScreenCast in one session, one consent, restore token kept on disk."""
import json, os, select, threading, time
import gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib

PORTAL = "org.freedesktop.portal.Desktop"
PATH = "/org/freedesktop/portal/desktop"
CLIPBOARD = "org.freedesktop.portal.Clipboard"
TEXT_TYPES = ["text/plain;charset=utf-8", "text/plain"]


class PortalSession:
    def __init__(self, token_file, on_closed=lambda: None, log=lambda m: None):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.token_file = token_file
        self.log = log
        self.on_closed = on_closed  # the desktop ended the session: the person pressed "stop sharing", or the screen went away
        self.handle = None
        self.node = None
        self.streams = []
        self.clip_text = b""
        self.clip_served = threading.Event()
        self.owner_types, self.owner_is_us = [], False
        self.pw_fd = None
        self._n = 0
        sender = self.bus.get_unique_name()[1:].replace(".", "_")
        self.sender = sender

    def _tok(self, kind):
        self._n += 1
        return f"noyau_{kind}_{os.getpid()}_{self._n}"

    def _proxy(self, iface):
        return Gio.DBusProxy.new_sync(self.bus, Gio.DBusProxyFlags.NONE, None, PORTAL, PATH, iface, None)

    def _request(self, proxy, method, params_builder, timeout_s=120):
        """Call a portal method that answers through a Request/Response signal; returns (code, results)."""
        token = self._tok("req")
        req_path = f"/org/freedesktop/portal/desktop/request/{self.sender}/{token}"
        loop = GLib.MainLoop()
        out = {}
        def on_resp(_c, _s, _p, _i, _sig, params):
            out["code"], out["results"] = params.unpack()
            loop.quit()
        sub = self.bus.signal_subscribe(PORTAL, "org.freedesktop.portal.Request", "Response", req_path, None, Gio.DBusSignalFlags.NONE, on_resp)
        try:
            proxy.call_sync(method, params_builder(token), Gio.DBusCallFlags.NONE, -1, None)
            GLib.timeout_add_seconds(timeout_s, loop.quit)
            loop.run()
        finally:
            self.bus.signal_unsubscribe(sub)
        if "code" not in out:
            raise RuntimeError("The desktop did not answer the screen sharing request in time.")
        return out["code"], out["results"]

    def start(self, timeout_s=120):
        rd = self._proxy("org.freedesktop.portal.RemoteDesktop")
        sc = self._proxy("org.freedesktop.portal.ScreenCast")
        V = GLib.Variant
        code, res = self._request(rd, "CreateSession", lambda t: V("(a{sv})", ({
            "handle_token": V("s", t), "session_handle_token": V("s", self._tok("sess"))},)))
        if code != 0:
            raise RuntimeError("The desktop refused to create a remote desktop session.")
        self.handle = res["session_handle"]
        self.bus.signal_subscribe(PORTAL, "org.freedesktop.portal.Session", "Closed", self.handle, None, Gio.DBusSignalFlags.NONE, lambda *_: self.on_closed())
        restore = None
        try:
            restore = json.load(open(self.token_file)).get("restore_token")
        except Exception:
            pass
        self.clipboard = False
        try:
            self.bus.call_sync(PORTAL, PATH, CLIPBOARD, "RequestClipboard", V("(oa{sv})", (self.handle, {})), None, Gio.DBusCallFlags.NONE, 3000, None)
            self.clipboard = True
            self.bus.signal_subscribe(PORTAL, CLIPBOARD, "SelectionTransfer", PATH, None, Gio.DBusSignalFlags.NONE, self._on_transfer)
            self.bus.signal_subscribe(PORTAL, CLIPBOARD, "SelectionOwnerChanged", PATH, None, Gio.DBusSignalFlags.NONE, self._on_owner)
        except Exception:
            pass
        opts = {"types": V("u", 3), "persist_mode": V("u", 2)}  # keyboard + pointer; persist until revoked
        if restore:
            opts["restore_token"] = V("s", restore)
        code, _ = self._request(rd, "SelectDevices", lambda t: V("(oa{sv})", (self.handle, {"handle_token": V("s", t), **opts})))
        if code != 0:
            raise RuntimeError("The desktop refused keyboard and mouse control.")
        code, _ = self._request(sc, "SelectSources", lambda t: V("(oa{sv})", (self.handle, {
            "handle_token": V("s", t), "types": V("u", 1), "multiple": V("b", True), "cursor_mode": V("u", 4)})))  # 4 = metadata
        if code != 0:
            raise RuntimeError("The desktop refused screen capture.")
        code, res = self._request(rd, "Start", lambda t: V("(osa{sv})", (self.handle, "", {"handle_token": V("s", t)})), timeout_s)
        if code != 0:
            raise RuntimeError("Screen control was not allowed: accept the sharing request on the computer once.")
        if res.get("restore_token"):
            os.makedirs(os.path.dirname(self.token_file), exist_ok=True)
            fd = os.open(self.token_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump({"restore_token": res["restore_token"]}, f)
        self.streams = res.get("streams", [])
        self.devices = res.get("devices", 0)
        return res

    def open_pipewire_remote(self):
        sc = self._proxy("org.freedesktop.portal.ScreenCast")
        V = GLib.Variant
        reply, fds = sc.call_with_unix_fd_list_sync("OpenPipeWireRemote", V("(oa{sv})", (self.handle, {})), Gio.DBusCallFlags.NONE, -1, None, None)
        return fds.get(reply.unpack()[0])

    def notify(self, method, *args):
        rd = self._proxy("org.freedesktop.portal.RemoteDesktop")
        V = GLib.Variant
        sig = {"NotifyPointerMotion": "(oa{sv}dd)", "NotifyPointerMotionAbsolute": "(oa{sv}udd)", "NotifyPointerButton": "(oa{sv}iu)",
               "NotifyPointerAxisDiscrete": "(oa{sv}ui)", "NotifyKeyboardKeysym": "(oa{sv}iu)", "NotifyKeyboardKeycode": "(oa{sv}iu)"}[method]
        rd.call_sync(method, V(sig, (self.handle, {}, *args)), Gio.DBusCallFlags.NONE, -1, None)

    def _on_owner(self, _c, _s, _p, _i, _sig, params):
        handle, options = params.unpack()
        if handle != self.handle:
            return
        # Portals differ here: a plain list, or a list wrapped in a tuple.
        types = options.get("mime_types") or []
        self.owner_types = list(types[0]) if isinstance(types, tuple) and types and isinstance(types[0], list) else list(types)
        self.owner_is_us = bool(options.get("session_is_owner"))

    def read_clipboard(self, timeout=1.0):
        """The text somebody else has on the clipboard, or None (empty, an image, nothing readable)."""
        kind = next((item for item in TEXT_TYPES if item in self.owner_types), None)
        if self.owner_is_us or not kind:
            return None
        reply, fds = self._proxy(CLIPBOARD).call_with_unix_fd_list_sync("SelectionRead", GLib.Variant("(os)", (self.handle, kind)), Gio.DBusCallFlags.NONE, 2000, None, None)
        fd = fds.get(reply.unpack()[0])
        os.set_blocking(fd, False)
        data, deadline = b"", time.monotonic() + timeout
        with os.fdopen(fd, "rb", buffering=0) as source:
            while time.monotonic() < deadline:
                if not select.select([source], [], [], max(0.0, deadline - time.monotonic()))[0]:
                    break
                chunk = source.read(65536)
                if not chunk:
                    return data.decode("utf-8", "replace")
                data += chunk
        return None

    def set_clipboard(self, text):
        """Offers text as the session's selection; the application asks for it when it pastes (SelectionTransfer)."""
        self.clip_text = text.encode("utf-8")
        self.clip_served = threading.Event()
        self._proxy(CLIPBOARD).call_sync("SetSelection", GLib.Variant("(oa{sv})", (self.handle, {"mime_types": GLib.Variant("as", TEXT_TYPES)})), Gio.DBusCallFlags.NONE, 3000, None)

    def _on_transfer(self, _c, _s, _p, _i, _sig, params):
        session, _mime, serial = params.unpack()
        if session != self.handle:
            return
        V = GLib.Variant
        proxy = self._proxy(CLIPBOARD)
        try:
            reply, fds = proxy.call_with_unix_fd_list_sync("SelectionWrite", V("(ou)", (self.handle, serial)), Gio.DBusCallFlags.NONE, -1, None, None)
            fd = fds.get(reply.unpack()[0])
            with os.fdopen(fd, "wb") as out:
                out.write(self.clip_text)
            proxy.call_sync("SelectionWriteDone", V("(oub)", (self.handle, serial, True)), Gio.DBusCallFlags.NONE, -1, None)
            self.clip_served.set()
        except Exception as error:
            self.log(f"clipboard transfer failed: {error}")

    def clear_clipboard(self):
        try:
            self._proxy(CLIPBOARD).call_sync("SetSelection", GLib.Variant("(oa{sv})", (self.handle, {"mime_types": GLib.Variant("as", [])})), Gio.DBusCallFlags.NONE, -1, None)
        except Exception:
            pass

    def close(self):
        if self.handle:
            try:
                Gio.DBusProxy.new_sync(self.bus, Gio.DBusProxyFlags.NONE, None, PORTAL, self.handle, "org.freedesktop.portal.Session", None).call_sync("Close", None, Gio.DBusCallFlags.NONE, -1, None)
            except Exception:
                pass
            self.handle = None

