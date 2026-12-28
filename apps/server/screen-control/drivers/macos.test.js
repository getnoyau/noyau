// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DRIVERS, pickDriver, UNAVAILABLE } from "../drivers.js";
import { HelperClient } from "./macos/helper-client.js";
import { create, detect, info, macosDriver } from "./macos.js";

const FAKE = fileURLToPath(new URL("./macos/fake-helper.mjs", import.meta.url));
const withFake = (env = {}) => macosDriver({ env: { ...process.env, ...env }, command: process.execPath, args: [FAKE] });

test("the driver is found by drivers.js and only chosen on macOS with a console user", () => {
  assert.ok(DRIVERS.some((module) => module.info.id === "macos"));
  assert.deepEqual(info.platforms, ["darwin"]);
  const env = {};
  const release = "25.0.0";
  assert.deepEqual(detect({ env, release, hasConsole: () => true, hasHelper: () => true }), { available: true });
  assert.deepEqual(detect({ env, release, hasConsole: () => false }), { available: false, reason: "no-display" });
  assert.deepEqual(detect({ env, release, hasConsole: () => true, hasHelper: () => false }), { available: false, reason: "macos-helper" });
  assert.ok(info.messages["macos-helper"] && !info.messages["no-display"]);
  assert.equal(pickDriver({ platform: "linux", env: {} }).driver?.id === "macos", false);
  assert.equal(typeof create({ env: {} }).capture, "function");
});

test("turned off with NOYAU_MAC_SCREEN=0, or on a macOS the helper cannot run on, nothing is looked for, built or asked", () => {
  const looked = () => assert.fail("nothing may be looked for");
  const off = { NOYAU_MAC_SCREEN: "0" };
  assert.deepEqual(detect({ env: off, release: "25.0.0", hasConsole: looked, hasHelper: looked }), { available: false, reason: "macos" });
  assert.deepEqual(pickDriver({ platform: "darwin", env: off, hasConsole: looked, hasHelper: looked }), { driver: null, reason: "macos" });
  assert.deepEqual(detect({ env: {}, release: "22.6.0", hasConsole: looked, hasHelper: looked }), { available: false, reason: "macos-old" });
  assert.ok(UNAVAILABLE["macos-old"]);
});

test("capture returns the raw bytes of the region and size the pixels of the screen", async () => {
  const driver = withFake();
  await driver.open(() => {});
  assert.deepEqual(await driver.size(), { widthPx: 2880, heightPx: 1800 });
  const shot = await driver.capture({ x: 4, y: 8, width: 30, height: 10 });
  assert.equal(shot.widthPx, 30);
  assert.equal(shot.data.length, 30 * 10 * 4);
  const whole = await driver.capture();
  assert.equal(whole.data.length, 2880 * 1800 * 4);
  assert.deepEqual(await driver.pointer(), { x: 10, y: 20, mask: 0 });
  driver.close();
});

test("typing sends one character at a time and stops when beforeEach throws", async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "noyau-mac-test-")), "log");
  try {
    const driver = withFake({ FAKE_LOG: log });
    await driver.open(() => {});
    let count = 0;
    await assert.rejects(driver.type("héllo", async () => { if (++count > 2) throw new Error("taken over"); }), /taken over/);
    const typed = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.cmd === "type").map((entry) => entry.text);
    assert.deepEqual(typed, ["h", "é"]);
    driver.close();
  } finally {
    fs.rmSync(path.dirname(log), { recursive: true, force: true });
  }
});

test("line breaks and tabs are keys, not characters a web editor drops", async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "noyau-mac-test-")), "log");
  try {
    const driver = withFake({ FAKE_LOG: log });
    await driver.open(() => {});
    await driver.type("a\r\nb\n\tc");
    const sent = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => ["type", "press"].includes(entry.cmd)).map((entry) => entry.text ?? `<${entry.combo}>`);
    assert.deepEqual(sent, ["a", "<Enter>", "b", "<Enter>", "<Tab>", "c"]);
    driver.close();
  } finally {
    fs.rmSync(path.dirname(log), { recursive: true, force: true });
  }
});

test("a missing permission is said at open with the pane to open", async () => {
  const screen = withFake({ FAKE_SCREEN: "0" });
  await assert.rejects(screen.open(() => {}), /Screen Recording/);
  screen.close();
  const accessibility = withFake({ FAKE_ACCESSIBILITY: "0" });
  await assert.rejects(accessibility.open(() => {}), /Accessibility/);
  accessibility.close();
});

test("the person's input and the stop chord reach the core's callback, not the driver's own", async () => {
  const seen = [];
  const client = new HelperClient({ command: process.execPath, args: [FAKE], onEvent: (event) => seen.push(event.kind) });
  await client.ready;
  await client.request("emitInput");
  assert.deepEqual(seen, ["stop"]);
  client.close();
});

test("windows, focus and helper errors", async () => {
  const driver = withFake();
  await driver.open(() => {});
  const [window] = await driver.windows();
  assert.equal(window.app, "Notes");
  assert.equal(await driver.focusWindow(window.id), true);
  assert.equal(await driver.focusWindow(99), false);
  await assert.rejects(driver.press("Bogus"), /Unknown key/);
  driver.close();
  // A closed driver starts a fresh helper on its next use.
  assert.equal((await driver.size()).widthPx, 2880);
  driver.close();
});

test("settings panel ids, paste and field read-back follow the contract", async () => {
  const driver = withFake();
  await driver.open(() => {});
  assert.equal((await driver.windows())[0].appId, "com.apple.Notes");
  assert.equal(await driver.settingsPanel({ id: 5 }), "com.apple.Wi-Fi-Settings.extension");
  assert.equal(await driver.settingsPanel({ id: 6 }), null);
  assert.equal(await driver.settingsPanel({ id: 7 }), undefined);
  assert.equal(await driver.fieldValue(), "typed text");
  await driver.paste("héllo wörld");
  driver.close();
});

test("a state the helper could not read is an error, never 'not locked' or 'no password field'", async () => {
  const driver = withFake({ FAKE_UNREADABLE: "1" });
  await driver.open(() => {});
  await assert.rejects(driver.isLocked(), /could not be read/);
  await assert.rejects(driver.isPasswordFocused(), /could not be read/);
  await assert.rejects(driver.windows(), /could not be read/);
  driver.close();
});

test("a lost watch is told to the core as the person's input, the safe side", async () => {
  const seen = [];
  const driver = withFake({ FAKE_WATCHLOST: "1" });
  await driver.open((kind) => seen.push(kind));
  await driver.size();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(seen, ["key"]);
  driver.close();
});

test("windowAt names the window the system gives a click, or null", async () => {
  const driver = withFake();
  await driver.open(() => {});
  assert.equal((await driver.windowAt({ x: 1, y: 1 })).appId, "com.apple.Notes");
  assert.equal(await driver.windowAt({ x: 2, y: 2 }), null);
  driver.close();
});

test("with no active window keys are refused until a list names one", async () => {
  const driver = withFake({ FAKE_NO_ACTIVE: "1" });
  await driver.open(() => {});
  await driver.windows();
  await assert.rejects(driver.press("Enter"), /keyboard/);
  await assert.rejects(driver.type("a"), /keyboard/);
  await assert.rejects(driver.paste("a"), /keyboard/);
  driver.close();
});

test("readPage passes hasOpenList through when the browser's own list is open", async () => {
  const open = withFake({ FAKE_OPEN_LIST: "1" });
  await open.open(() => {});
  const page = await open.readPage();
  assert.equal(page.hasOpenList, true);
  assert.equal(page.controls[0].inBrowserList, true);
  open.close();
  const closed = withFake();
  await closed.open(() => {});
  assert.equal((await closed.readPage()).hasOpenList, undefined);
  closed.close();
});

test("the shortcuts that log out are a power choice before anything shows, other chords ask the screen", async () => {
  const driver = withFake();
  await driver.open(() => {});
  for (const press of ["Meta+Shift+q", "Meta+Shift+Alt+q", "Super+Shift+Q"]) assert.equal(await driver.powerChoice({ press }), true, press);
  for (const press of ["Meta+q", "Meta+Q", "Shift+q", "Enter"]) assert.equal(await driver.powerChoice({ press }), false, press);
  assert.equal(await driver.powerChoice(), false);
  assert.equal(await driver.isPasswordAsked(), false);
  driver.close();
});

test("an open power surface and a system password sheet are reported", async () => {
  const driver = withFake({ FAKE_POWER: "1", FAKE_PASSWORD_ASKED: "1" });
  await driver.open(() => {});
  assert.equal(await driver.powerChoice(), true);
  assert.equal(await driver.isPasswordAsked(), true);
  driver.close();
});

test("a picture arriving in many small pieces is put together, with the next reply behind it", async () => {
  const client = new HelperClient({ command: process.execPath, args: [FAKE] });
  await client.ready;
  const settled = [];
  client.pending.set(901, { resolve: (value) => settled.push(value), reject: assert.fail, timer: null });
  client.pending.set(902, { resolve: (value) => settled.push(value), reject: assert.fail, timer: null });
  const picture = Buffer.from(Array.from({ length: 5000 }, (_, index) => index % 251));
  const wire = Buffer.concat([Buffer.from(`${JSON.stringify({ id: 901, ok: true, bytes: picture.length })}\n`), picture, Buffer.from(`${JSON.stringify({ id: 902, ok: true, result: 1 })}\n`)]);
  for (let at = 0; at < wire.length; at += 7) client.feed(wire.subarray(at, at + 7));
  assert.ok(settled[0].bytes.equals(picture));
  assert.equal(settled[1].result, 1);
  client.close();
});

test("on a Mac a terminal the agent opened stays off limits", () => assert.equal(withFake().keepsOwnTerminalsOff, true));

test("on a Mac the shortcuts use Command, and an agent is told so", () => {
  const driver = withFake();
  assert.deepEqual(driver.shortcuts, { selectAll: "Meta+a", back: "Meta+ArrowLeft", forward: "Meta+ArrowRight", reload: "Meta+r", closeWindow: "Meta+w" });
  assert.match(driver.fileDialogHint, /Meta\+Shift\+g/);
  assert.match(info.keys, /Meta \(Command\)/);
});

test("with Safari in front, back and forward are its bracket shortcuts", async () => {
  const driver = withFake({ FAKE_SAFARI: "1" });
  await driver.open(() => {});
  await driver.windows();
  assert.deepEqual([driver.shortcuts.back, driver.shortcuts.forward], ["Meta+[", "Meta+]"]);
  driver.close();
});

test("a region that starts between two points of a Retina screen is captured on whole points and cut out", async () => {
  const driver = withFake();
  await driver.open(() => {});
  const shot = await driver.capture({ x: 313, y: 403, width: 96, height: 96 });
  assert.deepEqual([shot.widthPx, shot.heightPx, shot.data.length], [96, 96, 96 * 96 * 4]);
  driver.close();
});

test("the banner never throws, before the screen is opened, while it is and after it is closed", async () => {
  const driver = withFake();
  assert.doesNotThrow(() => driver.banner({ name: "Ada" }));
  await driver.open(() => {});
  assert.doesNotThrow(() => { driver.banner({ name: "Ada" }); driver.banner(null); });
  driver.close();
  assert.doesNotThrow(() => driver.banner(null));
});

test("until the reader has been tried in real browsers, every page it gives has a gap", async () => {
  for (const [isDocumentReaderProven, hasGap] of [[undefined, true], [true, false]]) {
    const driver = macosDriver({ env: process.env, command: process.execPath, args: [FAKE], isDocumentReaderProven });
    try {
      const page = await driver.readDocument();
      assert.deepEqual([page.hasGap, page.lines.length], [hasGap, 1]);
    } finally { driver.close(); }
  }
});
