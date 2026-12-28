// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { pickDriver } from "./drivers.js";
import * as windows from "./drivers/windows.js";
import { openInDefaultBrowser } from "./open-page.js";
import { systemNotifier } from "./system-notify.js";
import { windowsSide } from "./wsl.js";

const WSL_KERNEL = "6.6.87.2-microsoft-standard-WSL2";
const convert = ([flag]) => (flag === "-u" ? "/mnt/c/Windows/System32" : "\\\\wsl.localhost\\Ubuntu\\");
const side = (files, env = {}) => windowsSide({ env, platform: "linux", release: WSL_KERNEL, exists: (file) => files.includes(file), convert });
const POWERSHELL = "/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe";
const ON = ["/run/WSL", POWERSHELL, "/proc/sys/fs/binfmt_misc/WSLInterop"];

test("a WSL distribution is told from a Linux and from a container on a WSL kernel", () => {
  assert.equal(windowsSide({ env: {}, platform: "linux", release: "6.8.0-48-generic", exists: () => true, convert }), null);
  assert.equal(windowsSide({ env: {}, platform: "darwin", release: WSL_KERNEL, exists: () => true, convert }), null);
  assert.equal(side([]), null);
  assert.equal(side(["/run/WSL", POWERSHELL]).isOn, false);
  assert.equal(side(ON).isOn, true);
  assert.equal(side(ON).powershell, POWERSHELL);
});

test("under WSL the Windows screen wins over the Linux ones, and without interop none stands in", () => {
  const linux = { info: { id: "x11", platforms: ["linux"], priority: 10 }, detect: () => ({ available: true }), create: () => ({ id: "x11" }) };
  const pick = (found) => pickDriver({ platform: "linux", env: {}, drivers: [{ ...windows, create: () => ({ id: "windows" }) }, linux], side: () => found });
  assert.equal(pick(side(ON)).driver.id, "windows");
  assert.deepEqual(pick(side(["/run/WSL"])), { driver: null, reason: "wsl-interop" });
  assert.equal(pick(null).driver.id, "x11");
  // Outside WSL, the reason is the Linux driver's, not this one's.
  const blind = { ...linux, detect: () => ({ available: false, reason: "no-display" }) };
  assert.deepEqual(pickDriver({ platform: "linux", env: {}, drivers: [windows, blind], side: () => null }), { driver: null, reason: "no-display" });
});

test("a page opens in the Windows browser; no window of its own is promised there", async () => {
  const wsl = { isOn: true, rundll32: "/bin/echo" };
  const url = "https://example.com/?a=1&b=2";
  assert.equal(await openInDefaultBrowser(url, { platformName: "linux", env: {}, wsl }), true);
  assert.equal(await openInDefaultBrowser(url, { platformName: "linux", env: {}, isNewWindow: true, wsl }), false);
});

test("a notification goes to Windows, with what WSL must pass along", async () => {
  const calls = [];
  const notifier = systemNotifier({ platform: "linux", env: { WSLENV: "A/p" }, wsl: side(ON), exec: async (command, args, options) => { calls.push({ command, env: options.env }); return ""; } });
  assert.deepEqual(await notifier.notify({ title: "T", body: "B", url: "http://localhost:4242/" }), { ok: true });
  assert.equal(calls[0].command, POWERSHELL);
  assert.equal(calls[0].env.NOYAU_ALERT_TITLE, "T");
  assert.equal(calls[0].env.WSLENV, "A/p:NOYAU_ALERT_TITLE:NOYAU_ALERT_BODY:NOYAU_ALERT_URL");
});
