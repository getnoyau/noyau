// SPDX-License-Identifier: AGPL-3.0-only
// Screen driver for Linux under Wayland (GNOME): screen through the ScreenCast portal (PipeWire), keyboard and mouse through the
// RemoteDesktop portal, both in one session that the person accepts once (the restore token spares the next ones), and the
// accessibility tree (AT-SPI). A small GNOME Shell extension says which window is in front and when the person uses the mouse,
// the keyboard or the stop shortcut: without it open() refuses. The contract every driver follows is in drivers/README.md;
// the Python helper, the extension and its installer are in drivers/wayland/.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { keysymOfName, keysymsOf, parseCombo } from "../keys.js";
import { SHORTCUTS_SCHEMA, isPowerShortcut } from "./wayland/power-shortcuts.js";

const run = promisify(execFile);
const HELPER = fileURLToPath(new URL("./wayland/helper.py", import.meta.url));
const INSTALLER = fileURLToPath(new URL("./wayland/install-extension.sh", import.meta.url));
const OPEN_TIMEOUT_MS = 125_000;
const REOPEN_PATIENCE_MS = 10_000;
const LOCK_RETRY_MS = 2000; // while locked, a viewer asks for pictures all the time: one new helper at most each time
const QUIET_MS = 1500; // after a lock, the person has just typed their password
const CALL_TIMEOUT_MS = 30_000;
const LOCKED = /^The screen is locked:/; // helper.py, SCREEN_LOCKED
const STDERR_KEEP = 2000;
const SETTINGS_PANEL_TIMEOUT_MS = 1500;
const [FOCUS_TURNS, FOCUS_WAIT_MS, FOCUS_POLL_MS] = [2, 600, 50];
const CHAR_KEYS = { "\n": keysymOfName("Enter"), "\t": keysymOfName("Tab") };
// Gaps keep an application from merging two quick strokes of the same key.
const KEY_GAP_S = 0.004;
// A key right after one of the agent's is taken for the agent's: its typing pauses this often (whichever comes
// first, over all the texts typed in a row), longer than OWN_EVENT_WINDOW
// (helper.py) and the shell's delay, so that the person's keys are heard.
const [LISTEN_EVERY_STROKES, LISTEN_EVERY_MS, LISTEN_MS] = [20, 1000, 250];

export const info = { id: "linux-wayland", platforms: ["linux"], priority: 20, messages: {
  "wayland-deps": "Screen control under Wayland needs python3-gi, gir1.2-atspi-2.0, gir1.2-gst-plugins-base-1.0 and gstreamer1.0-pipewire: install them with apt.",
  "wayland-consent": "Accept the screen sharing request that GNOME shows, once: Noyau then controls this screen.",
  "wayland-gnome-only": "Screen control under Wayland works with GNOME only: sign in to an X11 session.",
  "wayland-extension": `Screen control under Wayland needs Noyau's GNOME Shell extension, which is missing, turned off or too old: run bash "${INSTALLER}", then log out and back in.`,
  "wayland-extension-silent": "Noyau's GNOME Shell extension is there but does not answer; GNOME may still be starting. Try again in a moment. If it lasts, log out and back in.",
} };

let dependencies = null;
function hasDependencies() {
  if (dependencies !== null) return dependencies;
  const code = "import gi\ngi.require_version('Gst','1.0')\ngi.require_version('Atspi','2.0')\nfrom gi.repository import Gst, Atspi\nGst.init(None)\nassert Gst.ElementFactory.find('pipewiresrc')";
  try {
    execFileSync("python3", ["-I", "-c", code], { stdio: "ignore", timeout: 8000 });
    dependencies = true;
  } catch { dependencies = false; }
  return dependencies;
}

// The session bus the person's desktop answers on: the environment's, else the standard user bus.
function sessionEnv(env) {
  const runtime = env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}`;
  const bus = env.DBUS_SESSION_BUS_ADDRESS || (fs.existsSync(`${runtime}/bus`) ? `unix:path=${runtime}/bus` : "");
  return { ...env, XDG_RUNTIME_DIR: runtime, ...(bus ? { DBUS_SESSION_BUS_ADDRESS: bus } : {}) };
}

export function detect({ env = process.env, platform = process.platform, hasDeps = hasDependencies, hasBus = (value) => Boolean(sessionEnv(value).DBUS_SESSION_BUS_ADDRESS) } = {}) {
  if (platform !== "linux") return { available: false, reason: "unsupported" };
  const isWayland = env.XDG_SESSION_TYPE === "wayland" || Boolean(env.WAYLAND_DISPLAY);
  // A server started as a service may not know its desktop: open() then finds out.
  if (isWayland && env.XDG_CURRENT_DESKTOP && !env.XDG_CURRENT_DESKTOP.toUpperCase().split(":").includes("GNOME")) return { available: false, reason: "wayland-gnome-only" };
  if (!isWayland || !hasBus(env)) return { available: false, reason: "no-display" };
  if (!hasDeps()) return { available: false, reason: "wayland-deps" };
  return { available: true };
}

const fail = (message, statusCode = 400, isForAgent = false) => Object.assign(new Error(message), { statusCode, ...(isForAgent ? { isForAgent } : {}) });

export function linuxWaylandDriver({ env = process.env, tokenFile = null, command = "python3", args = ["-I", "-W", "ignore", HELPER], lockRetryMs = LOCK_RETRY_MS, reopenPatienceMs = REOPEN_PATIENCE_MS, quietMs = QUIET_MS } = {}) {
  let child = null;
  let nextId = 1;
  let onPhysicalInput = null;
  let opening = null;
  let isClosed = false;
  let isReopening = false; // the lock screen ended the session
  let hold = null; // { error, untilMs }: what every call answers after a lock, without a new helper
  let quietFromMs = null; // set by a reopening, until the person was seen to leave the mouse and the keyboard alone
  let heardAtMs = -Infinity;
  const row = { strokes: 0, sinceMs: 0, lastMs: 0 }; // what is typed without a break
  const pending = new Map(); // id -> { id, child, resolve, reject, timer }
  let shown = null; // the banner asked for: a helper opened again after a lock shows it again
  // Drawn by the shell extension. One that cannot be shown (an older extension) never stops the agent.
  function banner(info) {
    shown = info;
    if (child && !opening) call("banner", { show: Boolean(info), name: info?.name || "" }).catch(() => {});
  }

  function settle(id, message) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message);
    else entry.reject(fail(message.error || "The screen helper failed.", message.statusCode, message.isForAgent));
  }

  // Everything a helper says is read with its own state: one that was replaced can still talk, or end, after its successor started.
  function spawnHelper() {
    const helperEnv = sessionEnv(env);
    if (tokenFile) helperEnv.NOYAU_WAYLAND_TOKEN = tokenFile;
    const helper = spawn(command, args, { env: helperEnv, stdio: ["pipe", "pipe", "pipe"] });
    let buffer = Buffer.alloc(0);
    let picture = null; // the reply whose raw bytes are arriving: { message, left, parts }

    function onLine(line) {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      // The lock screen ended the sharing: this helper is over, the next call opens another one, which fails until the unlock.
      if (message.event === "locked") { if (helper === child) { child = null; isReopening = true; hold = { error: fail(message.message, 503, true), untilMs: Date.now() + lockRetryMs }; } helper.stdin.end(); } else if (message.event === "input") { if (helper === child) { heardAtMs = Date.now(); if (message.kind === "stop") quietFromMs = null; onPhysicalInput?.(message.kind); } } else if (message.bytes) picture = { message, left: message.bytes, parts: [] };
      else settle(message.id, message);
    }

    helper.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (picture) {
          const part = buffer.subarray(0, picture.left);
          picture.parts.push(part);
          picture.left -= part.length;
          buffer = buffer.subarray(part.length);
          if (picture.left > 0) return;
          const { message, parts } = picture;
          picture = null;
          settle(message.id, { ...message, data: Buffer.concat(parts) });
          continue;
        }
        const end = buffer.indexOf(10);
        if (end < 0) return;
        const line = buffer.subarray(0, end).toString("utf8");
        buffer = buffer.subarray(end + 1);
        onLine(line);
      }
    });
    helper.stderrTail = "";
    helper.stderr.on("data", (chunk) => { helper.stderrTail = (helper.stderrTail + chunk).slice(-STDERR_KEEP); });
    helper.stdin.on("error", () => {});
    const onEnd = () => {
      if (child === helper) child = null;
      for (const entry of [...pending.values()]) if (entry.child === helper) settle(entry.id, { error: "The Wayland screen helper stopped.", statusCode: 500 });
    };
    helper.on("error", onEnd);
    helper.on("exit", onEnd);
    return helper;
  }

  function call(op, params = {}, timeoutMs = CALL_TIMEOUT_MS) {
    const helper = child;
    if (!helper) return Promise.reject(fail("The screen is not open.", 404));
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(fail(`The screen helper did not answer "${op}" in time.`, 504)); }, timeoutMs);
      pending.set(id, { id, child: helper, resolve, reject, timer });
      helper.stdin.write(`${JSON.stringify({ id, op, ...params })}\n`);
    });
  }

  async function start() {
    const helper = spawnHelper();
    child = helper;
    try { await call("open", { timeout: 120 }, OPEN_TIMEOUT_MS); } catch (error) {
      const refusal = refusalOf(error, helper);
      helper.kill();
      if (child === helper) {
        child = null;
        if (isReopening) afterFailedReopening(refusal, error.message);
      }
      throw refusal;
    }
    if (child !== helper) throw fail("The screen is not open.", 404);
    if (isReopening) quietFromMs = Date.now();
    isReopening = false;
    if (shown) call("banner", { show: true, name: shown.name || "" }).catch(() => {});
  }

  function refusalOf(error, helper) {
    if (error.message === "no-extension") return fail(info.messages["wayland-extension"], 503);
    if (error.message === "silent-extension") return fail(info.messages["wayland-extension-silent"], 503);
    const detail = helper.stderrTail.trim().split("\n").at(-1);
    return fail(/accept|allowed|refused|share|locked/i.test(error.message) || !detail ? error.message : `${error.message} (${detail})`, 503, error.isForAgent);
  }

  // Still locked, or a shell that is busy: later. Anything else, a sharing request turned down above all, is the person's stop:
  // the next call must not ask them again.
  function afterFailedReopening(refusal, reason) {
    if (LOCKED.test(reason) || reason === "silent-extension") { hold = { error: refusal, untilMs: Date.now() + lockRetryMs }; return; }
    hold = { error: refusal, untilMs: Infinity };
    onPhysicalInput?.("stop");
  }

  // After a lock the session opens again by itself. GNOME may then ask the person again: the agent is told, and the request stays.
  async function ready() {
    if (isClosed) throw fail("The screen is not open.", 404);
    if (child && !opening) return;
    if (!opening && isReopening && Date.now() < hold.untilMs) throw hold.error;
    const open = openOnce();
    if (!isReopening) { await open; return; }
    open.catch(() => {});
    let timer;
    const pending = new Promise((_, reject) => { timer = setTimeout(() => reject(fail("GNOME asks the person again to share the screen, after the lock: run ask \"Accept the screen sharing request\" and wait, then try again.", 503, true)), reopenPatienceMs); });
    try { await Promise.race([open, pending]); } finally { clearTimeout(timer); }
  }

  function openOnce() {
    if (!opening) {
      const attempt = start().finally(() => { if (opening === attempt) opening = null; });
      opening = attempt;
    }
    return opening;
  }

  // What the person did between the unlock and the new session was not heard: inputs are refused until a quiet moment has passed.
  // Refused, never delayed: the core has just checked the windows and who holds the screen, and must do it again.
  async function readyToAct() {
    await ready();
    if (quietFromMs === null) return;
    if (Date.now() < Math.max(quietFromMs, heardAtMs) + quietMs) throw fail("The person has just unlocked the screen: nothing was done. Try again in two seconds.", 409, true);
    quietFromMs = null;
  }

  async function readOf(op, args, fallback) {
    await ready();
    let failure = "";
    const reply = await call(op, args, 20_000).catch((error) => { failure = error.message; return null; });
    try { return JSON.parse(reply?.text || ""); } catch { return fallback.note && failure ? { note: `${fallback.note} (${failure})` } : fallback; }
  }

  // Around each stroke or paste. The pause comes after it, never before: what the core has just checked must not grow old.
  // It never fails either: the core checks who has the screen before the next one, and types a text again when its paste fails.
  function beginStroke() { if (Date.now() - row.lastMs >= LISTEN_MS) [row.strokes, row.sinceMs] = [0, Date.now()]; }

  async function endStroke() {
    const nowMs = Date.now();
    row.strokes += 1;
    row.lastMs = nowMs;
    if (row.strokes < LISTEN_EVERY_STROKES && nowMs - row.sinceMs < LISTEN_EVERY_MS) return;
    await new Promise((resolve) => { setTimeout(resolve, LISTEN_MS); });
    [row.strokes, row.sinceMs] = [0, Date.now()];
  }

  // A desktop without these settings has no such shortcut; any other failure is one of powerChoice().
  async function listShortcuts() {
    try {
      return (await run("gsettings", ["list-recursively", SHORTCUTS_SCHEMA], { env: { ...sessionEnv(env), LC_ALL: "C" }, timeout: SETTINGS_PANEL_TIMEOUT_MS })).stdout;
    } catch (error) {
      if (/No such schema/.test(error.stderr)) return "";
      throw error;
    }
  }

  async function strike(events) { await call("keys", { events, gap: KEY_GAP_S }); }

  const driver = {
    banner,
    id: "linux-wayland",
    hearsPerson: true,

    async open(listener) {
      onPhysicalInput = listener;
      isClosed = false;
      isReopening = false;
      if (child && !opening) return;
      await openOnce();
    },

    async size() { await ready(); const { widthPx, heightPx } = await call("size"); return { widthPx, heightPx }; },

    async isLocked() {
      try { await ready(); return (await call("locked")).locked; } catch (error) { if (LOCKED.test(error.message)) return true; throw error; }
    },

    async capture(region) {
      await ready();
      const reply = await call("capture", region ? { region } : {});
      return { widthPx: reply.widthPx, heightPx: reply.heightPx, data: reply.data };
    },

    async pointer() { await ready(); const { x, y, mask } = await call("pointer"); return { x, y, mask }; },

    async move({ x, y }) { await readyToAct(); await call("move", { x: Math.round(x), y: Math.round(y) }); },

    async button(name, isDown) { await (isDown ? readyToAct() : ready()); await call("button", { name, down: Boolean(isDown) }); },

    async wheel(direction) { await readyToAct(); await call("wheel", { direction }); },

    async press(combo) {
      await readyToAct();
      const { modifiers, key } = parseCombo(combo);
      // Control+a is the a key, so the key of a chord is lowercased.
      const keysym = keysymOfName(key) || keysymsOf(modifiers.length ? key.toLowerCase() : key)[0];
      if (!keysym) throw fail(`This keyboard has no "${combo}" key.`);
      if (key === "Escape" && modifiers.includes("Control") && modifiers.includes("Alt")) throw fail("Control+Alt+Escape is the person's stop shortcut: it is never pressed for them.");
      const holds = modifiers.map((name) => keysymOfName(name));
      const events = [...holds.map((item) => [item, 1]), [keysym, 1], [keysym, 0], ...[...holds].reverse().map((item) => [item, 0])];
      await strike(events);
    },

    // beforeEach throws to stop between two characters (the person took the screen back). A character the keyboard layout lacks
    // (an em dash on a US layout) is pasted through the session's clipboard: GNOME drops a key it cannot find in the layout.
    async type(text, beforeEach) {
      await readyToAct();
      const lacking = new Set((await call("lacking", { chars: [...new Set(text)].filter((char) => !CHAR_KEYS[char] && keysymsOf(char)[0] > 0x7e) })).chars);
      for (const char of text) {
        await beforeEach?.();
        beginStroke();
        if (lacking.has(char)) await call("paste", { text: char });
        else {
          const keysym = CHAR_KEYS[char] || keysymsOf(char)[0];
          await strike([[keysym, 1], [keysym, 0]]);
        }
        await endStroke();
      }
    },

    async paste(text) {
      await readyToAct();
      beginStroke();
      try { await call("paste", { text }); } finally { await endStroke(); }
    },

    async fieldValue() { return (await readOf("field", {}, {})).value ?? null; },

    // A helper that is still opening holds nothing down and reads nothing: asking it would block close() until the time limit.
    async releaseAll() { if (child && !opening) await call("release").catch(() => {}); },

    close() {
      onPhysicalInput = null;
      shown = null; // the shell takes it down when the helper is gone
      isClosed = true;
      isReopening = false;
      quietFromMs = null;
      if (!child) return;
      const helper = child;
      // Still opening, it waits for the person's answer and reads nothing: once it is gone, GNOME takes its request away.
      if (opening) helper.kill("SIGKILL");
      try { helper.stdin.write(`${JSON.stringify({ id: nextId++, op: "close" })}\n`); } catch { /* already gone */ }
      setTimeout(() => helper.kill(), 1500).unref();
      child = null;
      opening = null;
    },

    async windows() {
      await ready();
      const { windows } = await call("windows");
      return windows.map((window) => ({ id: Number(window.id), title: window.title, app: window.app, ...(window.appId ? { appId: window.appId } : {}), x: window.x, y: window.y, width: window.width, height: window.height, isActive: Boolean(window.isActive), isMinimized: Boolean(window.isMinimized) }));
    },

    // GNOME Settings always has the same title: the setting where it keeps the panel shown is its id in every language.
    async settingsPanel(window) {
      if (!/control-center/i.test(window.app) && window.appId !== "org.gnome.Settings") return undefined;
      const reply = await run("gsettings", ["get", "org.gnome.Settings", "last-panel"], { env: sessionEnv(env), timeout: SETTINGS_PANEL_TIMEOUT_MS }).catch(() => null);
      return reply?.stdout.trim().replace(/^'|'$/g, "") || null;
    },

    // True once GNOME says that this very window has the keyboard. It can leave it where it was, seen with a window that had just
    // opened under one kept on top: asked again, it moves it. Never against the person, who may have chosen another meanwhile.
    async focusWindow(id) {
      const fromMs = Date.now();
      for (let turn = 0; turn < FOCUS_TURNS; turn += 1) {
        await readyToAct();
        if (heardAtMs >= fromMs || !(await call("focus", { window: String(id) })).isOpen) return false;
        for (const deadline = Date.now() + FOCUS_WAIT_MS; ;) {
          if ((await driver.windows()).some((window) => window.id === Number(id) && window.isActive)) return true;
          if (Date.now() >= deadline) break;
          await new Promise((resolve) => { setTimeout(resolve, FOCUS_POLL_MS); });
        }
      }
      return false;
    },

    // The shell grabs the keyboard for its own dialogs, menus and search.
    powerTakesKeyboard: true,

    // Fails when GNOME shows something that could not be read: the core then asks for the card.
    async powerChoice({ press } = {}) {
      await ready();
      if (press && isPowerShortcut(press, await listShortcuts())) return true;
      return (await call("power")).power;
    },

    // Fails when the reader could not find out: the core then refuses to type.
    async isPasswordFocused() {
      await ready();
      return (await call("password")).text.trim() === "password";
    },

    // The shell draws the password requests of the keyring and of the system itself: windows() never lists them.
    async isPasswordAsked() {
      await ready();
      return (await call("asked")).text.trim() === "yes";
    },

    async readPage() { return readOf("page", {}, { note: "The accessibility service did not answer: use screenshots." }); },
    async readDocument() { return readOf("document", {}, { note: "The accessibility service did not answer: use screenshots.", hasGap: true }); },
    async readPageOf(title) { return readOf("readpage", { title }, { note: "The accessibility service did not answer: use screenshots." }); },
    async readValueAt(point) {
      const reply = await readOf("value", { x: point.x, y: point.y }, { value: "" });
      return String(reply.value || "");
    },
    async chromeWindows() { return (await readOf("browsers", {}, { windows: [] })).windows || []; },

  };
  return driver;
}

export const create = ({ env = process.env } = {}) => linuxWaylandDriver({ env });

// Where the restore token lives by default (the helper reads the same path).
export const defaultTokenFile = () => path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "noyau", "wayland-screen.json");
