// SPDX-License-Identifier: AGPL-3.0-only
// Noyau screen helper: windows, focus, pointer and real-input events for Noyau's screen driver, and for nothing else.
// Nothing is exported until the driver leaves a ticket, and every call but Open is refused to a caller that did not
// redeem one (../../README.md, "Security").
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Clutter from "gi://Clutter";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import St from "gi://St";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { powerChoice } from "./power.js";

const NAME = "org.noyau.ScreenControl";
const OBJECT_PATH = "/org/noyau/ScreenControl";
const IFACE = `<node><interface name="${NAME}">
  <method name="Open"><arg type="s" direction="in" name="secret"/><arg type="u" direction="out"/></method>
  <method name="Windows"><arg type="s" direction="out"/></method>
  <method name="Focus"><arg type="s" direction="in" name="id"/><arg type="b" direction="out"/></method>
  <method name="Pointer"><arg type="i" direction="out"/><arg type="i" direction="out"/><arg type="u" direction="out"/></method>
  <method name="Warp"><arg type="i" direction="in" name="x"/><arg type="i" direction="in" name="y"/><arg type="b" direction="out"/></method>
  <method name="IsLocked"><arg type="b" direction="out"/></method>
  <method name="PowerChoice"><arg type="b" direction="out"/></method>
  <method name="Banner"><arg type="b" direction="in" name="show"/><arg type="s" direction="in" name="name"/><arg type="b" direction="out"/></method>
  <signal name="Input"><arg type="s"/><arg type="s"/></signal>
</interface></node>`;
// Method name -> type of its reply. Each one goes through _guard.
const GUARDED = { Windows: "(s)", Focus: "(b)", Pointer: "(iiu)", Warp: "(b)", IsLocked: "(b)", PowerChoice: "(b)", Banner: "(b)" };
const VERSION = 7;
const TICKET_LIFE_S = 10;
const LOOK_EVERY_MS = 100;
const [SEARCH_EVERY_MS, SEARCH_WAIT_MS] = [25, 1000];
const IN_WINDOW = "window:"; // as in helper.py
const BUTTONS = Clutter.ModifierType.BUTTON1_MASK | Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK;
const SEEN_US = 50_000; // activity this soon after an event of the stage is that same event
const TICKET_MAX_BYTES = 128;
const SECRET_MIN_CHARS = 64;
const STOP_BINDING = "cycle-panels";
const TYPES = new Set([Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG, Meta.WindowType.UTILITY]);
const CTRL_ALT = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK;

// The screen belongs to the person at it: their language, not the agent's. The same words as ../../../banner.py.
const BANNER_TEXTS = {
  en: ["%s is controlling this computer", "An agent", "Ctrl+Alt+Esc to stop"],
  fr: ["%s contrôle cet ordinateur", "Un agent", "Ctrl+Alt+Échap pour arrêter"],
  es: ["%s está controlando este equipo", "Un agente", "Ctrl+Alt+Esc para detenerlo"],
  de: ["%s steuert diesen Computer", "Ein Agent", "Ctrl+Alt+Esc zum Stoppen"],
};

export default class NoyauScreen extends Extension {
  enable() {
    this._bus = Gio.DBus.session;
    this._clients = new Map(); // unique bus name -> watch id
    this._dbus = null;
    this._ticketTimer = this._lookTimer = this._knock = 0;
    this._tickets = null;
    try { this._start(); } catch (error) { this.disable(); throw error; }
  }

  // The folder comes last: the driver takes it for an extension that is on.
  _start() {
    const [busId] = this._bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetId", null, null, Gio.DBusCallFlags.NONE, 1000, null).deepUnpack();
    // The driver says that it left a ticket. Not a file monitor: the system gives each user a limited number of them, and with
    // none left the extension could not start.
    this._knock = this._bus.signal_subscribe(null, NAME, "Knock", OBJECT_PATH, null, Gio.DBusSignalFlags.NONE, () => this._onKnock());
    // One folder per session bus: a second desktop of the same user must not take this one's tickets.
    const folder = GLib.build_filenamev([GLib.get_user_runtime_dir(), `noyau-screen-${busId}`]);
    if (GLib.mkdir_with_parents(folder, 0o700) !== 0) throw new Error(`Cannot make ${folder}`);
    this._tickets = Gio.File.new_for_path(folder);
    this._clearTickets();
  }

  disable() {
    // The lock screen turns extensions off, maybe before the listener below hears of it. Turned off for another reason: "gone".
    if (this._capture && !this._sayLocking()) this._emit("gone", "");
    if (this._knock) this._bus.signal_unsubscribe(this._knock);
    if (this._lookTimer) GLib.source_remove(this._lookTimer);
    this._knock = this._lookTimer = 0;
    for (const id of this._clients.values()) Gio.bus_unwatch_name(id);
    this._clients.clear();
    this._withdraw();
    if (!this._tickets) return;
    this._clearTickets();
    try { this._tickets.delete(null); } catch { /* already gone */ }
    this._tickets = null;
  }

  // ---------- access ----------
  _expose() {
    if (!this._dbus) {
      const methods = { OpenAsync: ([secret], invocation) => this._open(secret, invocation) };
      for (const [name, reply] of Object.entries(GUARDED)) methods[`${name}Async`] = (args, invocation) => this._guard(name, reply, args, invocation);
      this._dbus = Gio.DBusExportedObject.wrapJSObject(IFACE, methods);
      this._dbus.export(this._bus, OBJECT_PATH);
    }
    if (this._ticketTimer) GLib.source_remove(this._ticketTimer);
    this._ticketTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TICKET_LIFE_S, () => {
      this._ticketTimer = 0;
      this._clearTickets();
      if (!this._clients.size) this._withdraw();
      return GLib.SOURCE_REMOVE;
    });
  }

  _withdraw() {
    this._stopListening();
    this._hideBanner();
    if (this._ticketTimer) GLib.source_remove(this._ticketTimer);
    this._ticketTimer = 0;
    this._dbus?.unexport();
    this._dbus = null;
  }

  // Any program may knock, as often as it likes: one look at the folder per LOOK_EVERY_MS, and only a ticket opens anything.
  _onKnock() {
    this._isKnockedAgain = Boolean(this._lookTimer);
    if (!this._lookTimer) this._look();
  }

  _look() {
    if (this._hasTicket()) this._expose();
    this._isKnockedAgain = false;
    this._lookTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LOOK_EVERY_MS, () => {
      this._lookTimer = 0;
      if (this._isKnockedAgain) this._look();
      return GLib.SOURCE_REMOVE;
    });
  }

  _hasTicket() {
    try { return this._tickets.enumerate_children("standard::name", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null).next_file(null) !== null; } catch { return false; }
  }

  _clearTickets() {
    try {
      const files = this._tickets.enumerate_children("standard::name", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
      for (let file = files.next_file(null); file; file = files.next_file(null)) this._tickets.get_child(file.get_name()).delete(null);
    } catch { /* the folder is gone: nothing to clear */ }
  }

  _refuse(invocation) { invocation.return_dbus_error(`${NAME}.Error.AccessDenied`, "Only Noyau's screen control may call this."); }

  _guard(name, reply, args, invocation) {
    if (!this._clients.has(invocation.get_sender())) { this._refuse(invocation); return; }
    const answer = (value) => invocation.return_value(new GLib.Variant(reply, Array.isArray(value) ? value : [value]));
    const fail = (error) => invocation.return_dbus_error(`${NAME}.Error.Failed`, String(error.message || error));
    try {
      const value = this[name](...args);
      if (value instanceof Promise) value.then(answer).catch(fail); else answer(value);
    } catch (error) { fail(error); }
  }

  // The bus, not the caller, says which process is calling; its ticket carries that process id as its name.
  _open(secret, invocation) {
    const sender = invocation.get_sender();
    this._bus.call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetConnectionUnixProcessID",
      new GLib.Variant("(s)", [sender]), new GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 1000, null, (bus, result) => {
        let isAllowed = false;
        try { isAllowed = Boolean(this._dbus) && this._redeem(bus.call_finish(result).deepUnpack()[0], secret); } catch { /* unknown caller: refused */ }
        if (!isAllowed) { this._refuse(invocation); return; }
        // Never admitted deaf: a client that would not hear the person gets an error, and the driver refuses to start.
        try { this._admit(sender); } catch (error) {
          this._dropClient(sender);
          invocation.return_dbus_error(`${NAME}.Error.Failed`, `Cannot listen to the person's input: ${error.message || error}`);
          return;
        }
        invocation.return_value(new GLib.Variant("(u)", [VERSION]));
      });
  }

  // A ticket serves once, right or wrong.
  _redeem(pid, secret) {
    const ticket = this._tickets.get_child(String(pid));
    try {
      const info = ticket.query_info("standard::type,standard::size,unix::uid,unix::mode", Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
      const isPrivate = info.get_file_type() === Gio.FileType.REGULAR && info.get_size() <= TICKET_MAX_BYTES
        && info.get_attribute_uint32("unix::uid") === new Gio.Credentials().get_unix_user() && (info.get_attribute_uint32("unix::mode") & 0o077) === 0;
      if (!isPrivate) return false;
      const [, bytes] = ticket.load_contents(null);
      const expected = new TextDecoder().decode(bytes);
      return expected.length >= SECRET_MIN_CHARS && expected === secret;
    } finally {
      try { ticket.delete(null); } catch { /* there was none */ }
    }
  }

  // The person's input is reported, and the stop shortcut taken, only while a client is connected; both end with it.
  _admit(sender) {
    if (!this._clients.has(sender)) {
      this._clients.set(sender, Gio.bus_watch_name_on_connection(this._bus, sender, Gio.BusNameWatcherFlags.NONE, null, () => this._dropClient(sender)));
    }
    this._listen();
  }

  _dropClient(sender) {
    if (this._clients.has(sender)) Gio.bus_unwatch_name(this._clients.get(sender));
    this._clients.delete(sender);
    if (!this._clients.size) this._withdraw();
  }

  _listen() {
    if (this._capture) return;
    [this._seenAtUs, this._pointer, this._activity, this._sharing, this._heardHandles] = [0, global.get_pointer(), 0, [], new Set()];
    this._capture = global.stage.connect("captured-event", (_stage, event) => {
      const kind = this._kindOf(event);
      if (kind) [this._seenAtUs, this._pointer] = [GLib.get_monotonic_time(), global.get_pointer()];
      if (kind) this._emit(kind, event.get_source_device()?.get_device_name() ?? "");
      // GNOME gives Ctrl+Alt+Escape to its panel switcher, which swallows the press: its release still arrives here.
      if (kind === "key" && event.get_key_symbol() === Clutter.KEY_Escape && (event.get_state() & CTRL_ALT) === CTRL_ALT) this._emit("stop", "");
      return Clutter.EVENT_PROPAGATE;
    });
    this._watchActivity();
    this._watchDevice();
    this._watchSharing();
    Meta.keybindings_set_custom_handler(STOP_BINDING, () => this._emit("stop", ""));
    Main.wm.allowKeybinding(STOP_BINDING, Shell.ActionMode.ALL);
  }

  // What is done in a Wayland window goes straight to it: the stage never sees it. GNOME's idle time does, without saying what it
  // was: the pointer tells a motion or a button, and anything else (a key, the wheel) is given as a key.
  _watchActivity() {
    const monitor = global.backend.get_core_idle_monitor();
    this._activity = monitor.add_user_active_watch(() => {
      this._activity = 0; // it serves once
      if (!this._capture) return;
      try { this._watchActivity(); } catch { // the next client must not find it half on
        this._emit("gone", "");
        this._stopListening();
        return;
      }
      const [x, y, mask] = global.get_pointer();
      if (GLib.get_monotonic_time() - this._seenAtUs <= SEEN_US) {
        // A click that opens a menu of the shell: the stage sees its press, not its release. Kept as pressed, the button would pass
        // for the person's at the next motion. Only a release is noted: a press would hide the person's.
        this._pointer[2] &= mask;
        // Elsewhere than the stage's event: a motion of its own, over a window. Said now, with its place, so that the helper can tell
        // whose it is; kept for later, it would be given in place of the next key.
        if (x !== this._pointer[0] || y !== this._pointer[1]) {
          [this._pointer[0], this._pointer[1]] = [x, y];
          this._emit("motion", `${IN_WINDOW}${x},${y}`);
        }
        return;
      }
      const [lastX, lastY, lastMask] = this._pointer;
      this._pointer = [x, y, mask];
      this._emit(((mask ^ lastMask) & BUTTONS) ? "button" : x !== lastX || y !== lastY ? "motion" : "key", `${IN_WINDOW}${x},${y}`);
    });
    if (!this._activity) throw new Error("GNOME gives no idle time");
  }

  // While the agent types, its keys hide the person's. GNOME also says when the input goes from one device to another.
  _watchDevice() {
    const id = global.backend.connect("last-device-changed", (_backend, device) => {
      const name = device?.get_device_name() ?? "";
      if (device?.get_device_type() === Clutter.InputDeviceType.KEYBOARD_DEVICE && !name.startsWith("Virtual")) this._emit("key", name);
    });
    this._sharing.push([global.backend, id]);
  }

  // GNOME ends every sharing when the lock screen comes, and the person ends it with the button of the top bar. Only this process
  // knows which came first: "ended" is said when the button asks for it or while the session is unlocked, "locking" when the lock
  // screen comes. The button's request itself is heard, because GNOME closes the sharing later: a lock at once would hide it.
  _watchSharing() {
    const remote = global.backend.get_remote_access_controller();
    const watch = (object, signal, callback) => this._sharing.push([object, object.connect(signal, callback)]);
    this._isDeaf = false; // a sharing whose stop request could not be hooked
    watch(Main.sessionMode, "updated", () => this._sayLocking());
    if (!remote) return;
    watch(remote, "new-handle", (_remote, handle) => {
      watch(handle, "stopped", () => { if (Main.sessionMode.allowScreencast) this._emit("ended", ""); });
      const { stop } = handle;
      const hooked = () => { this._emit("ended", ""); stop.call(handle); };
      try { handle.stop = hooked; } catch { /* told apart below */ }
      if (handle.stop === hooked) this._heardHandles.add(handle); else this._isDeaf = true;
    });
  }

  // Not said when no request to stop could have been heard: the driver then takes the end for the person's stop.
  _sayLocking() {
    const isProven = !Main.sessionMode.allowScreencast && this._heardHandles.size > 0 && !this._isDeaf;
    if (isProven) this._emit("locking", "");
    return isProven;
  }

  _stopListening() {
    if (!this._capture) return;
    global.stage.disconnect(this._capture);
    this._capture = null;
    if (this._activity) global.backend.get_core_idle_monitor().remove_watch(this._activity);
    this._activity = 0;
    for (const [object, id] of this._sharing) object.disconnect(id);
    this._sharing = [];
    for (const handle of this._heardHandles) delete handle.stop;
    this._heardHandles.clear();
    Meta.keybindings_set_custom_handler(STOP_BINDING, null);
    Main.wm.allowKeybinding(STOP_BINDING, Shell.ActionMode.NORMAL);
  }

  // Sent to each client by its own bus name: a signal without a destination reaches every listener of the session.
  _emit(kind, device) {
    for (const client of this._clients.keys()) this._bus.emit_signal(client, OBJECT_PATH, NAME, "Input", new GLib.Variant("(ss)", [kind, device]));
  }

  _kindOf(event) {
    switch (event.type()) {
      case Clutter.EventType.MOTION: case Clutter.EventType.TOUCH_UPDATE: return "motion";
      case Clutter.EventType.BUTTON_PRESS: case Clutter.EventType.BUTTON_RELEASE: case Clutter.EventType.SCROLL: case Clutter.EventType.TOUCH_BEGIN: return "button";
      case Clutter.EventType.KEY_PRESS: case Clutter.EventType.KEY_RELEASE: return "key";
      default: return null;
    }
  }

  // ---------- what a client may ask ----------
  // Every window a click can land on, topmost first, dialogs that no taskbar lists included; and always the one that has the
  // keyboard, whatever its kind. GNOME keeps naming that window while its overview is open, although the keys go to the search.
  _stack() {
    const front = global.display.focus_window;
    const windows = global.get_window_actors().map((actor) => actor.meta_window).filter((win) => win && (win === front || TYPES.has(win.get_window_type()))).reverse();
    return front && !windows.includes(front) ? [front, ...windows] : windows;
  }

  Windows() {
    const front = global.display.focus_window;
    const workspace = global.workspace_manager.get_active_workspace();
    return JSON.stringify(this._stack().map((win) => {
      const rect = win.get_frame_rect();
      const surface = win.get_buffer_rect(); // with the shadow an application draws around itself
      return {
        id: String(win.get_id()), title: win.get_title() || "", app: win.get_gtk_application_id() || win.get_wm_class() || "", pid: win.get_pid(),
        x: rect.x, y: rect.y, width: rect.width, height: rect.height, isActive: win === front, isMinimized: win.minimized || !win.located_on_workspace(workspace),
        surface: { x: surface.x, y: surface.y, width: surface.width, height: surface.height },
      };
    }));
  }

  Focus(id) {
    const win = this._stack().find((item) => String(item.get_id()) === id);
    if (!win) return false;
    // Keys would go to the Activities search while the overview is up.
    if (Main.overview.visible) Main.overview.hide();
    if (win.minimized) win.unminimize();
    Main.activateWindow(win);
    return true;
  }

  Pointer() {
    const [x, y, mods] = global.get_pointer();
    return [x, y, mods];
  }

  // Puts the pointer somewhere without crossing the space between: a jump out of the hot corner would press it.
  Warp(x, y) {
    const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
    backend.get_default_seat().warp_pointer(x, y);
    if (this._pointer) this._pointer = [x, y, this._pointer[2]];
    return true;
  }

  // A search that is still running after the wait may show such a choice: true.
  PowerChoice() {
    const now = powerChoice(Main);
    if (now !== null) return now;
    return new Promise((resolve, reject) => {
      const untilUs = GLib.get_monotonic_time() + SEARCH_WAIT_MS * 1000;
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, SEARCH_EVERY_MS, () => {
        try {
          const choice = powerChoice(Main);
          if (choice === null && GLib.get_monotonic_time() < untilUs) return GLib.SOURCE_CONTINUE;
          resolve(choice ?? true);
        } catch (error) { reject(error); }
        return GLib.SOURCE_REMOVE;
      });
    });
  }

  // At the top of the primary screen while an agent controls it: the shell's own, so no window, above full screen ones too.
  // Not reactive and out of the input region, every click goes to what is under it.
  Banner(isShown, name) {
    if (!isShown) { this._hideBanner(); return true; }
    const [title, someone, hint] = BANNER_TEXTS[GLib.get_language_names()[0].slice(0, 2)] ?? BANNER_TEXTS.en;
    if (!this._banner) {
      const box = new St.BoxLayout({ style: "background-color: #1f1f23; color: #ffffff; font-size: 13px; padding: 7px 14px; spacing: 10px;" });
      for (const style of ["color: #ff5d52;", "", "color: #c9c9d1;"]) box.add_child(new St.Label({ style }));
      Main.layoutManager.addTopChrome(box); // defaults: no space reserved, kept over full screen windows
      const place = () => {
        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor) box.set_position(monitor.x + Math.max(0, Math.round((monitor.width - box.get_preferred_size()[2]) / 2)), monitor.y);
      };
      this._banner = { box, place, monitors: Main.layoutManager.connect("monitors-changed", place) };
    }
    const texts = ["●", title.replace("%s", () => String(name).slice(0, 60) || someone), hint];
    this._banner.box.get_children().forEach((label, index) => label.set_text(texts[index]));
    this._banner.place();
    return true;
  }

  _hideBanner() {
    if (!this._banner) return;
    Main.layoutManager.disconnect(this._banner.monitors);
    this._banner.box.destroy();
    this._banner = null;
  }

  // The mode changes first, before the lock screen shows; `locked` comes later.
  IsLocked() { return !Main.sessionMode.allowScreencast || (Main.screenShield?.locked ?? false); }
}
