// SPDX-License-Identifier: AGPL-3.0-only
// Screen driver for macOS: a Swift helper (macos/helper.swift) does ScreenCaptureKit capture, CGEvent input and the
// Accessibility (AX) tree. It runs as an application of its own (macos/app.js), which alone holds Screen Recording and
// Accessibility; this file speaks to it over its socket. The contract every driver follows is in drivers/README.md.
// The helper and its permissions: docs/macos-screen-helper.md.
import os from "node:os";
import fs from "node:fs";
import { parseCombo } from "../keys.js";
import { newWindowIn } from "../tidy.js";
import { defaultBrowser, findApps, isAppRunning, openApp } from "./macos/apps.js";
import { restartHelper, connectHelper, isMacScreenOff, isMacTooOld, isTestHelper, isInstalled } from "./macos/app.js";
import { HelperClient } from "./macos/helper-client.js";
import { CAFFEINATE, displayAwake } from "./macos/awake.js";
import { serviceState } from "../../platform/service-upgrade.js";

const READY_TIMEOUT_MS = 10_000;
// How long a display that was asleep has to come back, and how often the lock is read meanwhile.
const WAKE_WAIT_MS = 5_000;
const WAKE_POLL_MS = 250;
// The helper's whole-page reader has not been tried in Safari, Firefox or Chrome: until it has, every page it gives has a gap,
// so that nothing is sent on its word.
const IS_DOCUMENT_READER_PROVEN = false;
// Browsers (bundle ids) where focusedField named the kind of a field and the sites of its frames right, with the signed helper.
// One is added only after that trial: until then no code is typed in it.
const PROVEN_FIELD_BROWSERS = [];
// A browser brought forward, then its new window, each looked for this long.
const WINDOW_TURNS = 20;
const WINDOW_TURN_MS = 250;
const PANE = "System Settings > Privacy & Security";
const KEYS = "This computer is a Mac: use Meta (Command) where you would use Control (Meta+a, Meta+c, Meta+v, Meta+l, Meta+t, Meta+w, Meta+r). Back is Meta+ArrowLeft, except in Safari, where it is Meta+[ (forward Meta+]). open-app <name> opens an application; a minimized or hidden window is listed, and focus brings it back. In a file dialog, Meta+Shift+g then type the path.";

// Command+Shift+Q logs out (with Option too, at once): nothing shows on the screen before it.
function isLogOutChord(combo) {
  try {
    const { modifiers, key } = parseCombo(combo);
    return key.toLowerCase() === "q" && modifiers.includes("Meta") && modifiers.includes("Shift");
  } catch { return false; }
}

// BGRA rows of `stride` pixels -> the box of them.
function crop(data, stride, { x, y, width, height }) {
  const cut = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row += 1) data.copy(cut, row * width * 4, ((y + row) * stride + x) * 4, ((y + row) * stride + x + width) * 4);
  return cut;
}

const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, reject) => { setTimeout(() => reject(new Error(message)), ms).unref(); })]);

// Why the helper turns this server away, as the agent that waits for the screen reads it.
const REFUSALS = {
  "": "The screen helper refused this Noyau server: restart Noyau, then try again.",
  "not-service": "The screen helper only serves Noyau running as its service, and this server was not started by it.",
  "option-missing": "The Noyau service was created before the screen helper existed: the founder updates it in Settings > Agents > Computer control.",
  "node-old": "The screen helper needs a newer Node.js than the one running this Noyau server.",
};

export function macosDriver({ env = process.env, command = null, args = [], isDocumentReaderProven = IS_DOCUMENT_READER_PROVEN, provenFieldBrowsers = PROVEN_FIELD_BROWSERS, caffeinate = command ? null : CAFFEINATE, wakeWaitMs = WAKE_WAIT_MS } = {}) {
  const display = displayAwake(caffeinate);
  let waking = null;
  let helper = null;
  let starting = null;
  let onPhysicalInput = null;
  let permissions = null;

  const onEvent = (event) => { if (event.event === "input") onPhysicalInput?.(event.kind); else if (event.event === "watchLost") onPhysicalInput?.("key"); };
  // A command given: a helper started as a child, for tests. Else the installed app.
  async function open() {
    if (!command) return connectHelper({ isTest: isTestHelper(env), onEvent });
    const client = new HelperClient({ command, args, env, onEvent });
    const hello = await withTimeout(client.ready, READY_TIMEOUT_MS, "The macOS screen helper did not start.").catch((error) => { client.close(); throw error; });
    return { client, hello };
  }

  const restart = () => (command ? Promise.resolve(true) : restartHelper({ isTest: isTestHelper(env) }).catch(() => false));

  async function connected() {
    if (helper && !helper.isClosed) return helper;
    starting ||= (async () => {
      const opened = await open().catch(async (error) => {
        if (error.code !== "refused") throw error;
        const { reason } = command ? { reason: "" } : await serviceState();
        throw Object.assign(new Error(REFUSALS[reason] || REFUSALS[""]), { isForAgent: true, statusCode: 503 });
      });
      permissions = opened.hello;
      helper = opened.client;
      return helper;
    })().finally(() => { starting = null; });
    return starting;
  }

  const ask = async (cmd, fields) => (await (await connected()).request(cmd, fields));
  const result = async (cmd, fields) => (await ask(cmd, fields)).result;
  // macOS says "locked" as soon as the display sleeps, even on a Mac that asks for no password: only a display that is on tells.
  async function isLockedOnceAwake() {
    const asked = helper;
    const assertStillOpen = () => { if (!asked || helper !== asked || asked.isClosed) throw new Error("The macOS screen helper stopped."); };
    assertStillOpen();
    display.wake();
    const deadlineMs = performance.now() + wakeWaitMs;
    while (performance.now() < deadlineMs) {
      await new Promise((resolve) => { setTimeout(resolve, WAKE_POLL_MS); });
      // Closed meanwhile, or gone: asking would start it again, and nobody knows whether the screen is locked.
      assertStillOpen();
      if (!(await asked.request("locked")).result) return false;
    }
    return true;
  }

  // The last window list named nobody with the keyboard: keys must not go to an unknown target.
  let noActiveWindow = false;
  // Safari does not take Command+Left as Back, and Firefox does not take Command+[ on every keyboard: the browser in front decides.
  let isSafariInFront = false;
  const needKeyboardOwner = () => { if (noActiveWindow) throw new Error("No window has the keyboard, so nothing can be typed."); };

  return {
    id: "macos",
    hearsPerson: true,
    // Command does on a Mac what Control does elsewhere: Control+A goes to the start of the line, F5 does nothing in Chrome.
    shortcuts: {
      selectAll: "Meta+a", reload: "Meta+r", closeWindow: "Meta+w",
      get back() { return isSafariInFront ? "Meta+[" : "Meta+ArrowLeft"; },
      get forward() { return isSafariInFront ? "Meta+]" : "Meta+ArrowRight"; },
    },
    fileDialogHint: "in the dialog press Meta+Shift+g, type the file's full path, press Enter, then Enter again",
    // Terminal may hold grants the agent lacks (Full Disk Access, Automation), and the agent has its own shell already.
    keepsOwnTerminalsOff: true,
    findApps,
    openApp,
    isAppRunning,
    // The browser of this app, or the one that opens the person's links: its bundle id.
    browserId: async (app = null) => app?.bundleId || await defaultBrowser(),
    // A new window of that browser, in front; its id, or null. Any window already there is the person's.
    async newWindow(app = null, check = () => {}) {
      const bundleId = await this.browserId(app);
      if (!bundleId) return null;
      const wait = async (pick) => {
        for (let turn = 0; turn < WINDOW_TURNS; turn += 1) {
          const found = pick(await this.windows());
          if (found) return found;
          await new Promise((resolve) => { setTimeout(resolve, WINDOW_TURN_MS); });
        }
        return null;
      };
      check();
      await openApp(app || { bundleId });
      if (!await wait((list) => list.find((one) => one.isActive && one.appId === bundleId && !(one.layer > 0)))) return null;
      const before = new Set((await this.windows()).map((one) => one.id));
      check();
      await this.press("Meta+n");
      return (await wait((list) => newWindowIn(list, bundleId, before)))?.id ?? null;
    },
    personIdleMs: async () => (await result("idle")).ms,

    // On the screen itself: { name } while that agent controls it, null to take it down. Never throws.
    banner(info) {
      if (!helper || helper.isClosed) return;
      helper.request("banner", info ? { name: String(info.name || "") } : {}).catch(() => {});
    },

    // Missing permission is said now, in the words of the pane the owner must open.
    async open(listener) {
      onPhysicalInput = listener;
      // Asked again: the person may have allowed it since the helper started.
      permissions = await result("permissions");
      // Given while the helper was running: it only knows once started again.
      if ((!permissions.screen || !permissions.accessibility) && await restart()) {
        helper?.close();
        helper = null;
        permissions = await result("permissions");
      }
      if (!permissions.screen) throw new Error(`Screen Recording is not allowed for Noyau Screen Helper: ${PANE} > Screen & System Audio Recording, switch it on. After an update of the helper, remove it from that list first.`);
      if (!permissions.accessibility) throw new Error(`Accessibility is not allowed for Noyau Screen Helper: ${PANE} > Accessibility, switch it on. After an update of the helper, remove it from that list first.`);
    },

    async size() {
      const { widthPx, heightPx } = await result("size");
      return { widthPx, heightPx };
    },

    async isLocked({ canWake = false } = {}) {
      if (!await result("locked")) return false;
      if (!canWake) return true;
      waking ||= isLockedOnceAwake().finally(() => { waking = null; });
      return waking;
    },
    keepAwake(isOn) { if (isOn) display.hold(); else display.release(); },
    isPasswordFocused: () => result("passwordFocused"),
    focusedField: () => result("focusedField"),
    isPasswordAsked: () => result("passwordAsked"),
    // Asked of the screen each time: the browser in front may have changed.
    isFieldProven: async () => provenFieldBrowsers.length > 0 && provenFieldBrowsers.includes((await result("windows")).find((window) => window.isActive)?.appId),
    async powerChoice({ press } = {}) { return (Boolean(press) && isLogOutChord(press)) || result("powerChoice"); },

    // ScreenCaptureKit moves a region that does not start on a whole point (odd pixels of a Retina screen) by a pixel, so
    // that text no longer compares with the full picture: ask for whole points and cut the region out.
    async capture(region) {
      if (!region) {
        const { result: shape, bytes } = await ask("capture", {});
        return { data: bytes, widthPx: shape.widthPx, heightPx: shape.heightPx };
      }
      const { scale = 1 } = await result("size");
      const x = Math.floor(region.x / scale) * scale;
      const y = Math.floor(region.y / scale) * scale;
      const wide = { x, y, width: Math.ceil((region.x + region.width) / scale) * scale - x, height: Math.ceil((region.y + region.height) / scale) * scale - y };
      const { result: shape, bytes } = await ask("capture", { region: wide });
      if (shape.widthPx === region.width && shape.heightPx === region.height) return { data: bytes, widthPx: shape.widthPx, heightPx: shape.heightPx };
      return { data: crop(bytes, shape.widthPx, { x: region.x - x, y: region.y - y, width: region.width, height: region.height }), widthPx: region.width, heightPx: region.height };
    },

    pointer: () => result("pointer"),
    async move({ x, y }) { await result("move", { x, y }); },
    // isByPerson: the server saw a signed-in person make this click; the helper then lets it reach a permission window.
    async button(name, isDown, { isByPerson = false } = {}) { await result("button", { name, down: Boolean(isDown), ...(isByPerson === true ? { byPerson: true } : {}) }); },
    async wheel(direction) { await result("wheel", { direction }); },
    async press(combo) { needKeyboardOwner(); await result("press", { combo }); },

    // beforeEach throws to stop between two characters (the person took the screen back).
    async type(text, beforeEach) {
      needKeyboardOwner();
      // A line break or a tab sent as a character is dropped by web editors (YouTube Studio): they are keys, as on Linux and Windows.
      for (const char of String(text).replace(/\r\n?/g, "\n")) {
        await beforeEach?.();
        if (char === "\n" || char === "\t") await result("press", { combo: char === "\n" ? "Enter" : "Tab" });
        else await result("type", { text: char });
      }
    },

    async releaseAll() {
      if (!helper || helper.isClosed) return;
      await result("releaseAll").catch(() => {});
    },

    close() {
      onPhysicalInput = null;
      display.release();
      helper?.close();
      helper = null;
    },

    async windows() {
      const list = await result("windows");
      const active = list.find((window) => window.isActive);
      noActiveWindow = !active;
      isSafariInFront = active?.appId === "com.apple.Safari";
      return list;
    },
    async focusWindow(id) { return Boolean(await result("focus", { window: id })); },
    // The id of the System Settings pane shown, the same in every display language; null when unreadable, undefined for other apps.
    async settingsPanel(window) {
      const answer = await result("settingsPanel", { window: window?.id ?? window });
      return answer.isSettings ? answer.panel ?? null : undefined;
    },
    // What this macOS exposes as ids in a window (to learn the pane ids on a real machine).
    settingsDump: (window) => result("settingsDump", { window: window?.id ?? window }),
    windowAt: ({ x, y }) => result("windowAt", { x, y }),
    // Slot comparison only: the accessibility hit test.
    windowAtAccessibility: ({ x, y }) => result("windowAtAccessibility", { x, y }),
    focusProbe: () => result("focusProbe"),
    async paste(text) { needKeyboardOwner(); await result("paste", { text: String(text) }); },
    async fieldValue() { return result("fieldValue"); },
    readPage: () => result("readPage"),
    // The whole web page in front, line by line. A helper that cannot say it leaves a gap: the person is asked.
    readDocument: () => result("document")
      .then((page) => (isDocumentReaderProven ? page : { ...page, isReadGapped: page.hasGap === true, hasGap: true }))
      .catch(() => ({ note: "The screen helper could not read this page: use screenshots.", hasGap: true })),
    // Only for a window that Noyau opened itself.
    closeWindow: (id) => result("closeWindow", { window: id }),
    chromeWindows: () => result("browserWindows"),
    readPageOf: (title) => result("readPageOf", { title: String(title) }),
    async readValueAt({ x, y }) { return String(await result("valueAt", { x, y }) || ""); },
  };
}

// ---------- driver contract (drivers/README.md) ----------
export const info = { id: "macos", platforms: ["darwin"], priority: 10, keys: KEYS, messages: {
  "macos-old": "Screen control on a Mac needs macOS 14 or newer.",
  "macos-helper": "Screen control needs its helper app on this Mac: install it in Settings > Agents, or run noyau screen-helper install.",
} };

export function detect({ env = process.env, hasHelper = (variables) => isInstalled({ isTest: isTestHelper(variables) }), hasConsole = hasConsoleUser, release = os.release() } = {}) {
  // Turned off, or a Mac the helper cannot run on: said first, so that nothing is looked for or asked.
  if (isMacScreenOff(env)) return { available: false, reason: "macos" };
  if (isMacTooOld(release)) return { available: false, reason: "macos-old" };
  if (!hasConsole(env)) return { available: false, reason: "no-display" };
  if (!hasHelper(env)) return { available: false, reason: "macos-helper" };
  return { available: true };
}

// /dev/console belongs to the person signed in at the screen (root at the login window).
function hasConsoleUser() {
  try { return fs.statSync("/dev/console").uid === process.getuid(); } catch { return false; }
}

export const create = ({ env = process.env } = {}) => macosDriver({ env });
