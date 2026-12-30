// SPDX-License-Identifier: AGPL-3.0-only
// Screen driver for Linux under X11. The contract every driver follows is in drivers/README.md.
import fs from "node:fs";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { KeyMap, keysymsOf } from "../keys.js";
import { X11Client, displayNumber } from "./x11-client.js";
import { windowAt } from "../scale.js";
import { X11Windows } from "./x11-windows.js";
import { createBanner } from "./banner.js";
import { SHORTCUTS_SCHEMA, isPowerShortcut } from "./wayland/power-shortcuts.js";

const run = promisify(execFile);
const BUTTONS = { left: 1, middle: 2, right: 3 };
const WHEEL = { up: 4, down: 5 };
const LOCK_CHECK_TIMEOUT_MS = 1500;
const SETTINGS_PANEL_TIMEOUT_MS = 1500;
// An application needs a moment to learn a key that was just given a new character.
const KEYMAP_SETTLE_MS = 60;
const CLIPBOARD_HELPER = fileURLToPath(new URL("./clipboard.py", import.meta.url));
const PASTE_SETTLE_MS = 250;
const HELPER_TIMEOUT_MS = 4000;
const PASTE_TOTAL_MS = 9000;
// A short pause between two keystrokes: an application that gets them too fast drops or doubles characters.
const KEY_DELAY_MS = 6;
const GNOME_POWER = fileURLToPath(new URL("./gnome-power.py", import.meta.url));
const GNOME_POWER_TIMEOUT_MS = 4000;
const PAGE_READER = fileURLToPath(new URL("./page-reader.py", import.meta.url));
const PAGE_READER_TIMEOUT_MS = 12_000;
const DOCUMENT_TIMEOUT_MS = 16_000;
const PASSWORD_TIMEOUT_MS = 10_000;
// A desktop without the service, unlike one whose service is slow, will never say more: the library ends the reader with this.
const NO_ACCESSIBILITY = /Couldn't connect to accessibility bus/;
const SILENT_PAGE = "The accessibility service did not answer: use screenshots.";
// Control and Alt in the pointer's modifier mask; with Escape, the stop shortcut.
const STOP_MODIFIERS = (1 << 2) | (1 << 3);

async function* readLines(stream) {
  let buffer = "";
  for await (const chunk of stream) {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) { yield buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1); }
  }
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The shell's own name comes first: org.gnome.ScreenSaver may be a helper that is not running while the screen is locked.
const GNOME_LOCK_NAMES = ["org.gnome.Shell.ScreenShield", "org.gnome.ScreenSaver"];

// No stdout: nobody there to answer, or a refusal. A service that is there and stays silent may hide a lock, so that is an error.
async function askBus(env, bus, name, objectPath, method, ...args) {
  try {
    return await run("gdbus", ["call", bus, "--dest", name, "--object-path", objectPath, "--method", method, ...args], { env: { ...env, LC_ALL: "C" }, timeout: LOCK_CHECK_TIMEOUT_MS });
  } catch (error) {
    const stderr = String(error.stderr);
    if (error.killed || /Did not receive a reply|Timeout was reached/i.test(stderr)) throw new Error("The lock service did not answer.");
    return { stdout: "", stderr };
  }
}

// GNOME makes its lock screen only when GDM runs: this is the question it asks itself at startup.
async function isGnomeWithoutLock(env) {
  const { stderr } = await askBus(env, "--system", "org.gnome.DisplayManager", "/org/gnome/DisplayManager/Manager", "org.freedesktop.DBus.Properties.Get", "org.gnome.DisplayManager.Manager", "Version");
  return /ServiceUnknown|NameHasNoOwner/.test(stderr);
}

// A desktop without a lock service counts as unlocked.
async function isSessionLocked(env) {
  // Only services already running are asked: GNOME's helper is also installed without GNOME, where a call would start it for nothing.
  const { stdout: names } = await askBus(env, "--session", "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus.ListNames");
  const isRunning = (name) => names.includes(`'${name}'`);
  for (const name of GNOME_LOCK_NAMES.filter(isRunning)) {
    const { stdout } = await askBus(env, "--session", name, "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver.GetActive");
    if (stdout) return /true/.test(stdout);
  }
  if (isRunning("org.gnome.Shell") && !await isGnomeWithoutLock(env)) throw new Error("GNOME does not say whether the screen is locked.");
  if (!isRunning("org.freedesktop.ScreenSaver")) return false;
  const { stdout } = await askBus(env, "--session", "org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver", "org.freedesktop.ScreenSaver.GetActive");
  return /true/.test(stdout);
}

export function linuxX11Driver({ env = process.env, connect = (options) => X11Client.connect(options) } = {}) {
  const display = env.DISPLAY || ":0";
  let client = null;
  let windows = null;
  let connecting = null;
  let onPhysicalInput = null;
  const heldKeys = new Set();
  const heldButtons = new Set();
  const banner = createBanner({ env: { ...env, DISPLAY: display } });

  async function connected() {
    if (client && !client.isClosed) return client;
    connecting ||= connect({ display, env }).then(async (next) => {
      const { keycode: escapeKeycode } = new KeyMap(await next.keyboardMapping()).comboOf("Escape");
      await next.watchPhysicalInput((kind, keycode) => {
        if (kind === "key" && keycode === escapeKeycode) {
          next.pointer().then(({ mask }) => { if ((mask & STOP_MODIFIERS) === STOP_MODIFIERS) onPhysicalInput?.("stop"); }, () => {});
        }
        onPhysicalInput?.(kind);
      });
      // The environment does not always tell: Xwayland shows only some windows of a Wayland session, and does not hear the person.
      if (next.isXwayland) {
        next.close();
        throw Object.assign(new Error(info.messages.wayland), { statusCode: 503 });
      }
      client = next;
      windows = new X11Windows(next, { ownPid: banner.pid });
      return next;
    }).finally(() => { connecting = null; });
    return connecting;
  }

  function key(x11, keycode, isDown) {
    x11.fakeInput(isDown ? "keyPress" : "keyRelease", keycode);
    if (isDown) heldKeys.add(keycode);
    else heldKeys.delete(keycode);
  }

  async function strike(x11, { keycode, holds }) {
    try {
      for (const hold of holds) key(x11, hold, true);
      key(x11, keycode, true);
    } finally {
      key(x11, keycode, false);
      for (const hold of [...holds].reverse()) key(x11, hold, false);
    }
    await x11.sync();
  }

  async function gnomeShortcuts() {
    try {
      return (await run("gsettings", ["list-recursively", SHORTCUTS_SCHEMA], { env: { ...env, LC_ALL: "C" }, timeout: SETTINGS_PANEL_TIMEOUT_MS })).stdout;
    } catch (error) {
      if (/No such schema/.test(error.stderr)) return "";
      throw error;
    }
  }

  async function read(args, timeoutMs = PAGE_READER_TIMEOUT_MS) {
    const { stdout } = await run("python3", ["-I", "-W", "ignore", PAGE_READER, ...args], { env, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 4_000_000 });
    return JSON.parse(stdout);
  }

  const named = async (window) => JSON.stringify({ pid: await windows.processOf(window.id), title: window.title });

  // The window in front as X says: the accessibility tree alone would name another one when the front one is frozen.
  async function front() {
    await connected();
    const active = (await windows.list()).find((window) => window.isActive);
    if (active) return named(active);
    return await windows.managerName() ? "{}" : "null";
  }

  const keyMap = async (x11) => new KeyMap(await x11.keyboardMapping(), (await x11.pointer()).mask);

  return {
    id: "linux-x11",
    hearsPerson: true,
    banner,

    async open(listener) {
      onPhysicalInput = listener;
      await connected();
    },

    async size() {
      return (await connected()).geometry();
    },

    isLocked: () => isSessionLocked(env),

    // Only what the desktop's accessibility service tells: a window that exposes nothing counts as "no password". Fails when the
    // window in front did not answer: the core then refuses to type.
    async isPasswordFocused() {
      const { focus } = await read(["password", await front()], PASSWORD_TIMEOUT_MS).catch((error) => {
        if (NO_ACCESSIBILITY.test(error.stderr) || error.code === "ENOENT") return {};
        throw error;
      });
      return focus === "password";
    },

    // The page in the front window through the accessibility tree: text and controls with their screen centres.
    async readPage() {
      try { return await read(["front", await front()]); } catch { return { note: SILENT_PAGE }; }
    },

    // The whole web page in front, line by line: for a text that has to be read to its end, such as somebody's comment.
    async readDocument() {
      try { return await read(["document", await front()], DOCUMENT_TIMEOUT_MS); } catch { return { note: SILENT_PAGE, hasGap: true }; }
    },

    // Every browser window of every process, with the address of the page it shows.
    async chromeWindows() {
      return (await read(["windows"]).catch(() => null))?.windows || [];
    },

    // The page of the browser window with exactly this title, front or not.
    readPageOf: (title) => read(["read", String(title)]).catch(() => ({ note: SILENT_PAGE })),

    // What the element under a screen point shows (a key in a console), for saving it to the vault: only in the window on top there.
    async readValueAt(point) {
      try {
        await connected();
        const window = windowAt(await windows.list(), point);
        if (!window) return "";
        return String((await read(["value", String(Math.round(point.x)), String(Math.round(point.y)), await named(window)])).value || "");
      } catch { return ""; }
    },

    async windows() {
      await connected();
      return windows.list();
    },

    // GNOME Settings always has the same title: the setting where it keeps the panel shown is its id in every language.
    async settingsPanel(window) {
      if (!/control-center/i.test(window.app)) return undefined;
      const reply = await run("gsettings", ["get", "org.gnome.Settings", "last-panel"], { env, timeout: SETTINGS_PANEL_TIMEOUT_MS }).catch(() => null);
      return reply?.stdout.trim().replace(/^'|'$/g, "") || null;
    },

    // MATE and Cinnamon ask in a window that confirms by itself after a minute (see power-guard.js).
    asksPowerInWindows: true,

    // The shell grabs the keyboard for its own dialogs, menus and search.
    powerTakesKeyboard: true,

    // GNOME draws these choices itself; the other desktops ask in a window, which the core knows by its program.
    async powerChoice({ press } = {}) {
      await connected();
      if (await windows.managerName() !== "GNOME Shell") return false;
      if (press && isPowerShortcut(press, await gnomeShortcuts())) return true;
      const { stdout } = await run("python3", ["-I", "-W", "ignore", GNOME_POWER], { env, timeout: GNOME_POWER_TIMEOUT_MS });
      return stdout.trim() !== "no";
    },

    async focusWindow(id) {
      await connected();
      return windows.focus(id);
    },

    async closeWindow(id) {
      await connected();
      return windows.close(id);
    },

    async capture(region) {
      const x11 = await connected();
      const { widthPx, heightPx } = await x11.geometry();
      const area = region || { x: 0, y: 0, width: widthPx, height: heightPx };
      return { data: await x11.image(area), widthPx: area.width, heightPx: area.height };
    },

    async pointer() {
      const { x, y } = await (await connected()).pointer();
      return { x, y };
    },

    async move({ x, y }) {
      const x11 = await connected();
      x11.fakeInput("motion", 0, { x, y });
      await x11.sync();
    },

    async button(name, isDown) {
      const x11 = await connected();
      x11.fakeInput(isDown ? "buttonPress" : "buttonRelease", BUTTONS[name]);
      if (isDown) heldButtons.add(name);
      else heldButtons.delete(name);
      await x11.sync();
    },

    async wheel(direction) {
      const x11 = await connected();
      x11.fakeInput("buttonPress", WHEEL[direction]);
      x11.fakeInput("buttonRelease", WHEEL[direction]);
      await x11.sync();
    },

    async press(combo) {
      const x11 = await connected();
      await strike(x11, (await keyMap(x11)).comboOf(combo));
    },

    // beforeEach throws to stop between two characters (the user took the screen back).
    async type(text, beforeEach) {
      const x11 = await connected();
      const map = await keyMap(x11);
      const spare = map.spareKeycode();
      try {
        for (const char of text) {
          await beforeEach();
          let stroke = map.strokeOf(char);
          if (!stroke?.keycode) {
            if (!spare) throw Object.assign(new Error(`This keyboard cannot type "${char}".`), { statusCode: 400 });
            const keysym = keysymsOf(char).at(-1);
            x11.setKeycode(spare, [keysym, keysym]);
            await x11.sync();
            await pause(KEYMAP_SETTLE_MS);
            stroke = { keycode: spare, holds: [] };
          }
          await strike(x11, stroke);
          await pause(KEY_DELAY_MS);
          if (stroke.keycode === spare) await pause(KEYMAP_SETTLE_MS);
        }
      } finally {
        if (spare && !x11.isClosed) x11.setKeycode(spare, [0, 0]);
      }
    },

    // Pastes text through the clipboard (long or non-ASCII text typed key by key loses or doubles characters) and gives the
    // person's clipboard back afterwards.
    async paste(text) {
      const x11 = await connected();
      // GTK must not look for a session bus, an accessibility bridge or settings storage: without them each lookup can wait for
      // a D-Bus timeout. Whatever goes wrong, the caller gets an error inside PASTE_TOTAL_MS and falls back to typing.
      const helperEnv = { ...env, NO_AT_BRIDGE: "1", GSETTINGS_BACKEND: "memory", GIO_USE_VFS: "local", GTK_USE_PORTAL: "0", GDK_BACKEND: "x11", DBUS_SESSION_BUS_ADDRESS: env.DBUS_SESSION_BUS_ADDRESS || "unix:path=/nonexistent" };
      const helper = spawn("python3", ["-I", CLIPBOARD_HELPER], { env: helperEnv, stdio: ["pipe", "pipe", "ignore"] });
      helper.on("error", () => {});
      helper.stdin.on("error", () => {});
      helper.stdout.setEncoding("utf8");
      const lines = readLines(helper.stdout);
      const next = (what) => Promise.race([lines.next(), pause(HELPER_TIMEOUT_MS).then(() => { throw new Error(`${what} timed out`); })]);
      let isPasted = false;
      const work = (async () => {
        helper.stdin.write(`${JSON.stringify(text)}\n`);
        if ((await next("the clipboard")).value !== "ready") throw new Error("the clipboard helper did not start");
        await strike(x11, (await keyMap(x11)).comboOf("Control+v"));
        isPasted = true;
        await pause(PASTE_SETTLE_MS);
        helper.stdin.write("restore\n");
        await next("giving the clipboard back").catch(() => {});
      })();
      let timer;
      const limit = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error("pasting timed out")), PASTE_TOTAL_MS); });
      try {
        await Promise.race([work, limit]);
        // It keeps serving the person's clipboard until something else takes it: let it go on alone.
        helper.unref();
      } catch (error) {
        helper.kill("SIGKILL");
        // Already pasted: only giving the clipboard back went wrong, and typing the text again would double it.
        if (isPasted) return;
        throw Object.assign(new Error(`The clipboard is not available here (${error.message}): type shorter text.`), { statusCode: 503 });
      } finally {
        clearTimeout(timer);
        helper.stdin.destroy();
        helper.stdout.destroy();
        work.catch(() => {});
      }
    },

    // The text of the focused editable field, or null when no application says (to check what was typed).
    async fieldValue() {
      // A hard limit besides execFile's own: a helper whose children keep its pipes open must never keep the agent waiting.
      const reading = front().then((window) => read(["field", window], HELPER_TIMEOUT_MS)).catch(() => null);
      return (await Promise.race([reading, pause(HELPER_TIMEOUT_MS + 1000).then(() => null)]))?.value ?? null;
    },

    // Nothing stays pressed once the agent stops, whatever it was doing.
    async releaseAll() {
      if (!client || client.isClosed) return;
      for (const keycode of heldKeys) client.fakeInput("keyRelease", keycode);
      for (const name of heldButtons) client.fakeInput("buttonRelease", BUTTONS[name]);
      heldKeys.clear();
      heldButtons.clear();
      await client.sync();
    },

    close() {
      onPhysicalInput = null;
      banner(null);
      client?.close();
      client = null;
    },
  };
}

// A server started without DISPLAY has no graphical session to control, even when an X socket exists on the machine.
export const hasX11Display = (env = process.env) => Boolean(env.DISPLAY) && displayNumber(env.DISPLAY) !== null;

// ---------- driver contract (drivers/README.md) ----------
export const info = { id: "linux-x11", platforms: ["linux"], priority: 10, messages: {
  wayland: "Screen control is not available yet under Wayland: sign in to an X11 session (\"Ubuntu on Xorg\").",
  "no-display": "This computer has no screen session Noyau can control.",
} };

// X11 needs its socket on this computer: a headless server or a container has none.
const socketExists = (env) => fs.existsSync(`/tmp/.X11-unix/X${displayNumber(env.DISPLAY || ":0")}`);

export function detect({ env = process.env, hasSocket = socketExists } = {}) {
  // Under Wayland an X11 socket also exists (Xwayland), but it neither shows nor controls the real screen.
  if (env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY) return { available: false, reason: "wayland" };
  if (!hasX11Display(env) || !hasSocket(env)) return { available: false, reason: "no-display" };
  return { available: true };
}

export const create = ({ env = process.env } = {}) => linuxX11Driver({ env });
