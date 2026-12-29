// SPDX-License-Identifier: AGPL-3.0-only
// Screen driver for Windows, also used by Noyau inside WSL2 (../wsl.js): GDI capture, SendInput, Win32 windows and UI Automation, all in one PowerShell host
// (windows-host.ps1) that runs in the signed-in user's session. The contract is in drivers/README.md.
// The UAC prompt and the lock screen run on a desktop no ordinary process can read or drive: isLocked() reports them
// and the core hands the screen to a person.
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { parseCombo } from "../keys.js";
import { interopSockets, useDesktopSocket, windowsEnv, windowsSide } from "../wsl.js";

const HOST_SCRIPT = fileURLToPath(new URL("./windows-host.ps1", import.meta.url));
const REQUEST_TIMEOUT_MS = 20_000;
const PAGE_TIMEOUT_MS = 12_000;
const START_TIMEOUT_MS = 45_000;
const FIELD_STEADY_MS = 4000;
const FIELD_POLL_MS = 200;
// The old picture stayed up to 430 ms after the names of the new page on one computer: a slower one needs a margin.
const PANEL_STEADY_MS = 1000;
const PANEL_POLL_MS = 200;
const MAX_STEADY_PANELS = 200;
const SETTINGS_PROCESS = /^SystemSettings$/i;
// NOYAU_WINDOWS_TRACE=1 prints how long each host call takes.
const TRACE = process.env.NOYAU_WINDOWS_TRACE === "1";

const VK = {
  Enter: 0x0d, Tab: 0x09, Escape: 0x1b, Backspace: 0x08, Delete: 0x2e, Space: 0x20, Insert: 0x2d,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28, Home: 0x24, End: 0x23, PageUp: 0x21, PageDown: 0x22,
  Control: 0xa2, Shift: 0xa0, Alt: 0xa4, Meta: 0x5b, Menu: 0x5d, PrintScreen: 0x2c,
};
const SHIFT_STATE = 1;
const CONTROL_STATE = 2;
const ALT_STATE = 4;

const SESSION_PROBE = ["-NoProfile", "-NonInteractive", "-Command", "[Diagnostics.Process]::GetCurrentProcess().SessionId"];
export const NO_DESKTOP = "Noyau cannot see your Windows screen: WSL was started without your desktop (by SSH, a service or a scheduled task). Restart Windows, sign in, and let Noyau start WSL: do not open it another way first.";
// The Windows session of what starts with this environment: 0 has no screen; null when nothing answers.
const sessionOf = (command, env) => new Promise((resolve) => {
  execFile(command, SESSION_PROBE, { env, timeout: 15_000 }, (error, stdout) => resolve(error || !/^\d+\s*$/.test(String(stdout)) ? null : Number(stdout)));
});

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
// The host reads ASCII only: anything else travels as a JSON escape.
const asAscii = (text) => text.replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

export function windowsDriver({ command = "powershell.exe", args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", HOST_SCRIPT], spawnHost = spawn, pageTimeoutMs = PAGE_TIMEOUT_MS, panelSteadyMs = PANEL_STEADY_MS, wsl = null, probeSession = sessionOf, sockets = interopSockets } = {}) {
  let host = null;
  let starting = null;
  let nextId = 1;
  let onPhysicalInput = null;
  let stderr = "";
  // What the core wants on the screen: a host that was replaced shows it again.
  let bannerName = null;
  const pending = new Map();
  // The heading pictures seen steady in the current Settings window, each with the names of its page.
  let steadyPanels = { windowId: null, namesOf: new Map() };

  // Only the calls of that host: one that was replaced can end after its successor got calls of its own.
  function failAll(error, child) {
    for (const [id, entry] of pending) {
      if (entry.child !== child) continue;
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(error);
    }
  }

  function onLine(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.event === "input") { onPhysicalInput?.(message.kind); return; }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.result);
    else entry.reject(Object.assign(new Error(message.error || "The Windows screen host failed."), { statusCode: 400 }));
  }

  function launch() {
    const child = spawnHost(command, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, ...(wsl ? { cwd: wsl.system32, env: windowsEnv() } : {}) });
    let buffered = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffered += chunk;
      let end;
      while ((end = buffered.indexOf("\n")) >= 0) { onLine(buffered.slice(0, end).trim()); buffered = buffered.slice(end + 1); }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    child.stdin.on("error", () => {});
    child.on("error", (error) => { if (host === child) host = null; failAll(Object.assign(new Error(`Windows PowerShell could not start: ${error.message}`), { statusCode: 500 }), child); });
    child.on("exit", () => {
      if (host === child) host = null;
      failAll(Object.assign(new Error(`The Windows screen host stopped. ${stderr.trim().split("\n")[0] || ""}`.trim()), { statusCode: 500 }), child);
    });
    return child;
  }

  function send(cmd, params = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const child = host;
    if (!child) return Promise.reject(httpError("The Windows screen host is not running.", 500));
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(httpError(`The Windows screen host did not answer "${cmd}" in time. ${stderr.trim().slice(0, 300)}`.trim(), 504));
        // A host stuck in one call (an application that does not answer accessibility) is replaced by the next call.
        if (host === child) { host = null; child.kill(); }
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer, child });
      if (TRACE) { const began = Date.now(); const done = pending.get(id); const { resolve: ok, reject: no } = done; done.resolve = (value) => { console.error(`[windows] ${cmd} ${Date.now() - began} ms`); ok(value); }; done.reject = (error) => { console.error(`[windows] ${cmd} failed after ${Date.now() - began} ms: ${error.message}`); no(error); }; }
      child.stdin.write(`${asAscii(JSON.stringify({ id, cmd, ...params }))}\n`);
    });
  }

  function sendBanner() {
    send("banner", bannerName === null ? { isShown: false } : { isShown: true, name: bannerName }).catch(() => {});
  }

  async function startHost() {
    host = launch();
    try { await send("init", wsl ? { refuseElevated: true } : {}, START_TIMEOUT_MS); } catch (error) { host?.kill(); host = null; throw error; }
  }

  // Under WSL, what Windows programs see is decided by what started WSL. Started without a desktop, the interop socket of a
  // process of the signed-in person (the task that keeps WSL awake) can still lead to it.
  async function startOnDesktop() {
    try { return await startHost(); } catch (error) {
      if (!wsl || await probeSession(command, windowsEnv()) !== 0) throw error;
    }
    for (const socket of sockets()) {
      if (!(await probeSession(command, { ...process.env, WSL_INTEROP: socket }) > 0)) continue;
      useDesktopSocket(socket);
      return startHost();
    }
    throw Object.assign(httpError(NO_DESKTOP, 503), { isForAgent: true });
  }

  async function connected() {
    if (host) return;
    starting ||= (async () => {
      await startOnDesktop();
      if (bannerName !== null) sendBanner();
    })().finally(() => { starting = null; });
    await starting;
  }

  async function call(cmd, params, timeoutMs) {
    await connected();
    return send(cmd, params, timeoutMs);
  }

  // [vk, ...] events of one chord: modifiers down, key down, key up, modifiers up.
  async function chordOf(combo) {
    const { modifiers, key } = parseCombo(combo);
    let vk = VK[key];
    const holds = modifiers.map((name) => VK[name]);
    if (!vk && /^F([1-9]|1[0-2])$/.test(key)) vk = 0x70 + Number(key.slice(1)) - 1;
    if (!vk) {
      const scan = await call("scan", { text: key });
      if (!scan) throw httpError(`This keyboard cannot type "${key}".`);
      vk = scan.vk;
      if (scan.state & SHIFT_STATE && !holds.includes(VK.Shift)) holds.push(VK.Shift);
      if (scan.state & CONTROL_STATE && !holds.includes(VK.Control)) holds.push(VK.Control);
      if (scan.state & ALT_STATE && !holds.includes(VK.Alt)) holds.push(VK.Alt);
    }
    return { vks: [...holds, vk, vk, ...[...holds].reverse()], downs: [...holds.map(() => true), true, false, ...holds.map(() => false)] };
  }

  const asPage = (reply) => reply || { note: "The accessibility service did not answer: use screenshots." };

  return {
    id: "windows",
    ...(wsl ? { fileDialogHint: `in the dialog type the file's Windows path (${wsl.windowsPath("/")}… for /… in this Linux) in the File name box and press Enter` } : {}),

    async open(listener) {
      onPhysicalInput = listener;
      await connected();
    },

    size: () => call("size"),
    // Both fail when the host does not answer: the core then refuses to act rather than guess.
    isLocked: () => call("locked"),
    isPasswordFocused: () => call("password"),

    async capture(region) {
      const area = region || { ...(await this.size()), x: 0, y: 0 };
      const reply = await call("capture", { x: Math.round(area.x ?? 0), y: Math.round(area.y ?? 0), width: Math.round(area.width ?? area.widthPx), height: Math.round(area.height ?? area.heightPx) });
      const data = inflateRawSync(Buffer.from(reply.data, "base64"));
      if (data.length !== reply.widthPx * reply.heightPx * 4) throw httpError("The screen picture came back incomplete: try again.", 502);
      return { data, widthPx: reply.widthPx, heightPx: reply.heightPx };
    },

    pointer: () => call("pointer"),
    async move({ x, y }) { await call("move", { x: Math.round(x), y: Math.round(y) }); },
    async button(name, isDown) { await call("button", { name, isDown: Boolean(isDown) }); },
    async wheel(direction) { await call("wheel", { notches: direction === "up" ? 1 : -1 }); },
    async press(combo) { await call("keys", await chordOf(combo)); },

    // beforeEach throws to stop between two characters (the user took the screen back).
    async type(text, beforeEach) {
      for (const char of text) {
        await beforeEach?.();
        await call("text", { text: char });
      }
    },

    async releaseAll() {
      if (host) await send("release").catch(() => {});
    },

    windows: () => call("windows"),
    windowAt: ({ x, y }) => call("windowAt", { x: Math.round(x), y: Math.round(y) }),
    // With Start open, windows() gives it as the front window: the agent can go on from there.
    isLauncherInFront: true,

    // The pill on the computer's own screen (drivers/README.md). It never starts the host by itself and never throws.
    banner(info) {
      bannerName = info ? String(info.name || "") : null;
      if (host) sendBanner();
    },

    // The core asks for the card on anything but false, an error included.
    powerChoice: () => call("power"),
    async focusWindow(id) { return Boolean(await call("focus", { window: Number(id) })); },

    // No paste(): Unicode keystrokes arrive whole here, so the person's clipboard is never touched.
    // An application goes on handling keystrokes after they were sent: the text counts once two reads agree.
    async fieldValue() {
      const read = () => call("field", {}, pageTimeoutMs).catch(() => null);
      const deadline = Date.now() + FIELD_STEADY_MS;
      let value = await read();
      while (value !== null && Date.now() < deadline) {
        await new Promise((resolve) => { setTimeout(resolve, FIELD_POLL_MS); });
        const next = await read();
        if (next === value) break;
        value = next;
      }
      return value;
    },
    // null (the core asks for the card) without any name, or while the page changes: the names change before the picture does,
    // and until then a click can still land on the page before. A picture already seen steady with these names is theirs.
    async settingsPanel(window) {
      if (!SETTINGS_PROCESS.test(String(window?.app || ""))) return undefined;
      const read = () => call("panel", { window: Number(window.id) }, pageTimeoutMs).catch(() => null);
      if (steadyPanels.windowId !== window.id) steadyPanels = { windowId: window.id, namesOf: new Map() };
      const { namesOf } = steadyPanels;
      const first = await read();
      if (!first?.pairs || !first.picture) return null;
      if (namesOf.get(first.picture) === first.pairs) return first.pairs;
      // A longer pause of this computer between two reads only makes the check longer.
      for (const end = Date.now() + panelSteadyMs; Date.now() < end;) {
        await new Promise((resolve) => { setTimeout(resolve, Math.min(PANEL_POLL_MS, panelSteadyMs)); });
        const next = await read();
        if (next?.pairs !== first.pairs || next.picture !== first.picture) return null;
      }
      // One picture with two sets of names: one of them was read during a change, and nothing tells which.
      if (namesOf.has(first.picture)) { namesOf.delete(first.picture); return null; }
      if (namesOf.size >= MAX_STEADY_PANELS) namesOf.clear();
      namesOf.set(first.picture, first.pairs);
      return first.pairs;
    },
    async readPage() { return asPage(await call("page", {}, pageTimeoutMs).catch(() => null)); },
    async readPageOf(title) { return asPage(await call("pageOf", { title: String(title) }, pageTimeoutMs).catch(() => null)); },
    async chromeWindows() { return (await call("chrome", {}, pageTimeoutMs).catch(() => null))?.windows || []; },
    async readValueAt(point) { return String(await call("value", { x: Math.round(point.x), y: Math.round(point.y) }, pageTimeoutMs).catch(() => "") || ""); },

    close() {
      onPhysicalInput = null;
      bannerName = null;
      const child = host;
      host = null;
      failAll(httpError("The screen driver was closed.", 499), child);
      if (child) { child.stdin.end(); setTimeout(() => child.kill(), 500).unref(); }
    },
  };
}

// ---------- driver contract (drivers/README.md) ----------
// Before the Linux drivers: under WSL they could only reach the Linux windows of WSLg, not the person's screen.
export const info = {
  id: "windows", platforms: ["win32", "linux"], priority: 30,
  keys: "This screen is Windows: Meta is the Windows key. In a file dialog type a Windows path; a file of a WSL install is under \\\\wsl.localhost\\<distribution>\\.",
  messages: { "wsl-interop": "Noyau runs in WSL and cannot start Windows programs: set enabled=true under [interop] in /etc/wsl.conf, then restart Windows." },
};

// A Windows service runs in the "Services" session; the host checks the session itself at open().
export function detect({ env = process.env, platform = process.platform, side = windowsSide } = {}) {
  if (platform === "linux") {
    const wsl = side({ env, platform });
    // Outside WSL the Linux drivers say why.
    if (!wsl) return { available: false, reason: "unsupported", isElsewhere: true };
    return wsl.isOn ? { available: true } : { available: false, reason: "wsl-interop", isFinal: true };
  }
  if (env.SESSIONNAME === "Services") return { available: false, reason: "no-display" };
  return { available: true };
}

export function create({ env = process.env } = {}) {
  const wsl = windowsSide({ env });
  if (!wsl) return windowsDriver();
  return windowsDriver({ wsl, command: wsl.powershell, args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", wsl.windowsPath(HOST_SCRIPT)] });
}
