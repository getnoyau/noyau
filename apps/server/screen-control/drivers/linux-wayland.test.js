// SPDX-License-Identifier: AGPL-3.0-only
// Unit checks need nothing. The real-GNOME tests run with NOYAU_REAL_GNOME=1 only, on a throwaway headless desktop
// (scripts/computer-bench/linux-wayland/headless-session.sh): never the screen of whoever runs the tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { detect, linuxWaylandDriver } from "./linux-wayland.js";
import { ScreenSession } from "../session.js";

const SESSION_SCRIPT = fileURLToPath(new URL("../../../../scripts/computer-bench/linux-wayland/headless-session.sh", import.meta.url));
const APPROVE = fileURLToPath(new URL("../../../../scripts/computer-bench/linux-wayland/approve-consent.py", import.meta.url));
const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
 // the driver's 250, less what a timer that fires early can take off
// Why the real-GNOME tests are skipped, or false when they run.
function skipReason(...programs) {
  if (process.env.NOYAU_REAL_GNOME !== "1") return "runs on request: NOYAU_REAL_GNOME=1";
  if (!fs.existsSync(APPROVE)) return "needs scripts/computer-bench/linux-wayland/approve-consent.py, which is not published";
  const missing = ["gnome-shell", "dbus-run-session", "zenity", ...programs].filter((name) => !has(name));
  if (missing.length) return `needs ${missing.join(", ")}`;
  if (!fs.existsSync("/usr/libexec/xdg-desktop-portal-gnome")) return "needs xdg-desktop-portal-gnome";
  return detect({ env: { XDG_SESSION_TYPE: "wayland", DBUS_SESSION_BUS_ADDRESS: "x" } }).available ? false : "needs python3-gi and its GStreamer and AT-SPI libraries";
}

async function until(check, what, timeoutMs = 20_000) {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    const value = await check();
    if (value) return value;
    await pause(150);
  }
  throw new Error(`Timed out: ${what}`);
}

// An ordinary window of one colour: it can be reduced, and a picture tells which one is on top.
const COLOUR_WINDOW = `
import sys, gi
gi.require_version("Gtk", "4.0")
from gi.repository import Gdk, GLib, Gtk
Gtk.init()
css = Gtk.CssProvider(); css.load_from_data(("window, box { background: %s; }" % sys.argv[2]).encode())
Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, 900)
window = Gtk.Window(title=sys.argv[1], default_width=600, default_height=400); window.set_child(Gtk.Box()); window.present()
if "full" in sys.argv: window.fullscreen()
GLib.MainLoop().run()
`;

// A headless GNOME of its own, its sharing request accepted; stopped and removed with the test.
async function startDesktop(t, { prepare = () => {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-wayland-"));
  prepare(dir);
  const shell = spawn(SESSION_SCRIPT, ["start", dir], { stdio: "ignore", detached: true });
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    execFileSync(SESSION_SCRIPT, ["stop", dir]);
    shell.kill();
    await pause(500);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await until(() => fs.existsSync(path.join(dir, "env")), "the headless desktop", 40_000);
  const env = { ...process.env, ...Object.fromEntries(fs.readFileSync(path.join(dir, "env"), "utf8").trim().split("\n").map((line) => line.split(/=(.*)/s).slice(0, 2))) };
  const tokenFile = path.join(dir, "token.json");
  const approver = spawn("python3", ["-W", "ignore", APPROVE, "60"], { env, stdio: ["ignore", "pipe", "ignore"] });
  const requests = { accepted: 0 };
  approver.stdout.on("data", (chunk) => { requests.accepted += String(chunk).split("approved").length - 1; });
  cleanups.push(() => approver.kill());
  return { env, tokenFile, cleanups, requests, approver };
}

// A stand-in for helper.py: it answers each line, and does what the text of the request asks for the odd cases.
const FAKE_HELPER = `
let isCut = false, strokes = 0, asked = 0;
const out = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, op, events } = JSON.parse(line);
  if (process.env.LIFE_FILE) {
    const files = require("node:fs");
    const life = () => files.readFileSync(process.env.LIFE_FILE, "utf8").trim();
    if (op === "open") {
      files.appendFileSync(process.env.KEYS_FILE, "[" + process.pid + "]\\n");
      const now = life();
      if (now === "locked") { out({ id, ok: false, error: "The screen is locked: wait.", isForAgent: true }); return; }
      if (now === "refused") { out({ id, ok: false, error: "The person did not accept the sharing request." }); return; }
      if (now === "asking") { const timer = setInterval(() => { if (life() === "open") { clearInterval(timer); files.appendFileSync(process.env.KEYS_FILE, "[\\"accepted\\"]\\n"); out({ id, ok: true }); } }, 20); return; }
      if (now === "person") setTimeout(() => out({ event: "input", kind: "key" }), 1000);
      out({ id, ok: true }); return;
    }
    if (op === "focus") { out({ id, ok: true, isOpen: true }); return; }
    if (op === "windows") { out({ id, ok: true, windows: [{ id: "1", title: "One", app: "one", isActive: true }] }); return; }
    if (op === "lacking") { out({ id, ok: true, chars: [] }); return; }
    if (op === "capture" && life() === "locked") { out({ event: "locked", message: "The screen is locked: wait." }); out({ id, ok: false, error: "The screen is locked: wait.", isForAgent: true }); return; }
    if (op === "capture") { out({ id, ok: true, widthPx: 1, heightPx: 1, bytes: 0 }); return; }
  }
  if (op === "close") { if (!isCut) out({ event: "input", kind: "stop" }); setTimeout(() => process.exit(0), 250); return; }
  if (op === "open" && process.env.FAKE.endsWith("-extension")) { out({ id, ok: false, error: process.env.FAKE }); return; }
  if (op === "power" && (process.env.FAKE.startsWith("power:") || process.env.FAKE === "moving")) { out({ id, ok: true, power: process.env.FAKE === "power:true" }); return; }
  // focus:N, the window has the keyboard once it was asked N times; focus:person, somebody touches the mouse after the first.
  if (op === "focus" && process.env.FAKE.startsWith("focus:")) {
    asked += 1;
    process.getBuiltinModule("node:fs").appendFileSync(process.env.KEYS_FILE, "[\\"focus\\"]\\n");
    if (process.env.FAKE === "focus:person") out({ event: "input", kind: "pointer" });
    out({ id, ok: true, isOpen: process.env.FAKE !== "focus:gone" }); return;
  }
  if (op === "windows" && process.env.FAKE.startsWith("focus:")) {
    const isMoved = asked >= Number(process.env.FAKE.slice(6));
    out({ id, ok: true, windows: [{ id: "1", title: "On top", app: "same", isActive: !isMoved }, { id: "2", title: "Asked", app: "same", isActive: isMoved }] }); return;
  }
  if (["windows", "locked", "password", "power"].includes(op)) { out({ id, ok: false, error: "no answer" }); return; }
  if (op === "pointer") { setTimeout(() => out({ id, ok: true, x: 1, y: 2, mask: 0 }), 500); return; }
  if (op === "capture") { isCut = true; process.stdout.write(JSON.stringify({ id, ok: true, widthPx: 1, heightPx: 1, bytes: 4 }) + "\\nab"); setTimeout(() => process.stdout.write("cd"), 600); return; }
  if (op === "asked") { out(process.env.FAKE === "moving" ? { id, ok: true, text: "no" } : { id, ok: false, error: "no answer" }); return; }
  if (op === "keys" || op === "paste") {
    require("node:fs").appendFileSync(process.env.KEYS_FILE, JSON.stringify(events ?? "paste") + "\\n");
    strokes += 1;
    // The person moves the mouse during the pause that follows the 20th.
    if (strokes === 20 && process.env.FAKE === "moving") for (let count = 0; count < 8; count += 1) setTimeout(() => out({ event: "input", kind: "motion" }), 150 + count * 10); // the core waits 120 ms before a text
  }
  out({ id, ok: true, widthPx: 10, heightPx: 10 });
});`;

function fakeDriver(t, fake = "", options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-wayland-fake-"));
  const keysFile = path.join(dir, "keys");
  fs.writeFileSync(keysFile, "");
  const driver = linuxWaylandDriver({ env: { ...process.env, FAKE: fake, KEYS_FILE: keysFile, ...(options.life ? { LIFE_FILE: path.join(dir, "life") } : {}) }, command: process.execPath, args: ["-e", FAKE_HELPER], ...options });
  const live = (life) => fs.writeFileSync(path.join(dir, "life"), life);
  if (options.life) live(options.life);
  t.after(() => { driver.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { driver, live, keys: () => fs.readFileSync(keysFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
}

test("powerChoice: the helper's yes or no, and an error when it could not find out", async (t) => {
  for (const isOffered of [true, false]) {
    const { driver } = fakeDriver(t, `power:${isOffered}`);
    await driver.open(() => {});
    assert.equal(await driver.powerChoice(), isOffered);
  }
  const { driver } = fakeDriver(t);
  await driver.open(() => {});
  await assert.rejects(driver.powerChoice(), /no answer/);
});

test("helper: a check that found nothing out is an error, never a reassuring answer", async (t) => {
  const { driver } = fakeDriver(t);
  await driver.open(() => {});
  for (const check of ["windows", "isLocked", "isPasswordFocused", "isPasswordAsked"]) await assert.rejects(driver[check](), /no answer/, check);
});

// A driver whose session a lock has just ended.
async function lockedDriver(t, options = {}) {
  const fake = fakeDriver(t, "", { life: "open", lockRetryMs: 0, quietMs: 0, ...options });
  const heard = [];
  await fake.driver.open((kind) => heard.push(kind));
  fake.live("locked");
  await assert.rejects(fake.driver.capture(), /screen is locked/);
  return { ...fake, heard };
}

test("after a lock: a sharing request turned down is a stop, never asked again", async (t) => {
  const { driver, live, keys, heard } = await lockedDriver(t);
  live("refused");
  await assert.rejects(driver.capture(), /did not accept/);
  live("open");
  for (let count = 0; count < 5; count += 1) await assert.rejects(driver.capture(), /did not accept/);
  assert.equal(keys().length, 2);
  assert.deepEqual(heard, ["stop"]);
});

test("helper: a mouse moved during the pause stops the core before the next character or paste", async (t) => {
  for (const [name, text, changes] of [["typed", "a".repeat(60), { paste: null }], ["before a paste", `${"a".repeat(19)}\n${"b".repeat(50)}`, {}], ["pasted", `${"a".repeat(18)}\t${"b".repeat(50)}\t${"c".repeat(50)}`, {}]]) { // no Enter: the core's own pause after it starts a new row of strokes
    const { driver, keys } = fakeDriver(t, "moving", { life: "open" });
    const calm = { windows: async () => [], windowAt: undefined, isLocked: async () => false, isPasswordFocused: async () => false, fieldValue: async () => null };
    const session = await new ScreenSession({ sessionId: "noyau-agent-pause", driver: { ...driver, ...calm, ...changes }, mode: "autonomous" }).start();
    await assert.rejects(session.act("agent", { type: "type", text }), /taken the screen back/, name);
    assert.equal(session.controller, "user");
    await pause(300);
    const sent = keys().filter((entry) => typeof entry[0] !== "number");
    assert.equal(sent.length, 20, `${name}: nothing after the 20th`);
    if (name === "pasted") assert.equal(sent.at(-1), "paste");
    await session.close();
  }
});

test("a password field is recognised, and an extension turned off stops the agent for good", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const secret = spawn("zenity", ["--password", "--title=Secret"], { env, stdio: "ignore" });
  cleanups.push(() => secret.kill());
  await until(async () => (await driver.windows()).some((item) => item.isActive), "the password dialog");
  await until(async () => await driver.isPasswordFocused(), "the password field", 5000);

  // The person turns the extensions off while the agent works.
  execFileSync("gsettings", ["set", "org.gnome.shell", "disable-user-extensions", "true"], { env });
  await until(() => driver.windows().then(() => false, () => true), "windows() to fail", 5000);
  await refuseAll(driver, /sharing was stopped/);
  await assert.rejects(driver.isLocked(), /sharing was stopped/);
  const second = linuxWaylandDriver({ env, tokenFile: `${tokenFile}.none` });
  cleanups.push(() => second.close());
  const beganMs = Date.now();
  await assert.rejects(second.open(() => {}), /install-extension\.sh/);
  assert.ok(Date.now() - beganMs < 5000, "refused before the sharing request");
  assert.equal(fs.existsSync(`${tokenFile}.none`), false);
  execFileSync("gsettings", ["set", "org.gnome.shell", "disable-user-extensions", "false"], { env });
  const next = linuxWaylandDriver({ env, tokenFile });
  cleanups.push(() => next.close());
  await until(() => next.open(() => {}).then(() => true, () => false), "a new session with the extension on again", 10_000);
  assert.ok((await next.windows()).length > 0);
  await refuseAll(driver, /sharing was stopped/);
});

test("GNOME's own stop sharing button stops the agent, and the last picture is not given again", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const heard = [];
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open((kind) => heard.push(kind));
  cleanups.push(() => driver.close());
  const { widthPx } = await driver.size();
  // The orange button of the top bar, there only while the screen is shared.
  const button = await until(async () => {
    const { data } = await driver.capture({ x: 0, y: 0, width: widthPx, height: 32 });
    const orange = [];
    for (let index = 0; index < data.length; index += 4) if (data[index] < 40 && data[index + 1] > 90 && data[index + 1] < 150 && data[index + 2] > 230) orange.push((index / 4) % widthPx);
    return orange.length > 200 && { x: Math.round((Math.min(...orange) + Math.max(...orange)) / 2), y: 16 };
  }, "the sharing button");
  assert.equal(heard.includes("stop"), false);
  await driver.move(button);
  await driver.button("left", true);
  await driver.button("left", false).catch(() => {});
  await until(() => heard.includes("stop"), "the stop", 5000);
  const calls = {
    capture: () => driver.capture(), move: () => driver.move({ x: 5, y: 5 }), button: () => driver.button("left", true), wheel: () => driver.wheel("up"), press: () => driver.press("a"), type: () => driver.type("a"),
    paste: () => driver.paste("a"), focusWindow: () => driver.focusWindow(1), windows: () => driver.windows(), isLocked: () => driver.isLocked(), isPasswordFocused: () => driver.isPasswordFocused(),
  };
  for (const [name, call] of Object.entries(calls)) await assert.rejects(call(), /sharing was stopped/, name);
  // No call shares the screen again behind the person's back.
  await pause(1500);
  await assert.rejects(driver.capture(), /sharing was stopped/);
  await driver.releaseAll();
});

// GNOME cuts remote access when the lock screen comes (ui/main.js, _sessionUpdated), except on a headless desktop: this extension
// does the same at the same moment, and gives the tests the orders a person's hands can produce.
const CUTTER = "cut-remote-access@test";
const CUTTER_CODE = `
import Gio from "gi://Gio";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
const IFACE = '<node><interface name="test.Cutter"><method name="Stop"/><method name="StopThenLock"/><method name="Cut"/><method name="LockModeOnly"/></interface></node>';
export default class {
  enable() {
    if (this.object) return;
    const remote = global.backend.get_remote_access_controller();
    const handles = new Set();
    remote.connect("new-handle", (_remote, handle) => { handles.add(handle); handle.connect("stopped", () => handles.delete(handle)); });
    let isCut = false;
    Main.sessionMode.connect("updated", () => {
      if (isCut === !Main.sessionMode.allowScreencast) return;
      isCut = !isCut;
      if (isCut) remote.inhibit_remote_access(); else remote.uninhibit_remote_access();
    });
    const stop = () => { for (const handle of [...handles]) handle.stop(); }; // what the button of the top bar does
    this.object = Gio.DBusExportedObject.wrapJSObject(IFACE, {
      Stop: stop, StopThenLock: () => { stop(); Main.screenShield.activate(true); },
      Cut: () => remote.inhibit_remote_access(), LockModeOnly: () => Main.sessionMode.pushMode("unlock-dialog"),
    });
    this.object.export(Gio.DBus.session, "/test/Cutter");
  }
  disable() {}
}`;

function installCutter(dir, uuid = CUTTER, code = CUTTER_CODE) {
  const folder = path.join(dir, "data/gnome-shell/extensions", uuid);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "extension.js"), code);
  fs.writeFileSync(path.join(folder, "metadata.json"), JSON.stringify({ uuid, name: "Test", description: "Test", "shell-version": ["45", "46", "47", "48", "49", "50"], "session-modes": ["user", "unlock-dialog"] }));
  const settings = path.join(dir, "config/glib-2.0/settings");
  fs.mkdirSync(settings, { recursive: true });
  fs.writeFileSync(path.join(settings, "keyfile"), `[org/gnome/shell]\nenabled-extensions=['${uuid}']\n`);
}

const gdbus = (env, dest, objectPath, method, ...args) => execFileSync("gdbus", ["call", "--session", "--dest", dest, "--object-path", objectPath, "--method", method, ...args], { env, encoding: "utf8" });
const showLock = (env, isShown) => gdbus(env, "org.gnome.ScreenSaver", "/org/gnome/ScreenSaver", "org.gnome.ScreenSaver.SetActive", String(isShown));

const refuseAll = async (driver, reason) => {
  const calls = { capture: () => driver.capture(), windows: () => driver.windows(), isPasswordFocused: () => driver.isPasswordFocused(), move: () => driver.move({ x: 5, y: 5 }), button: () => driver.button("left", true), press: () => driver.press("a"), type: () => driver.type("a"), paste: () => driver.paste("a") };
  for (const [name, call] of Object.entries(calls)) {
    const error = await call().then(() => ({ message: "no error" }), (failure) => failure);
    assert.match(error.message, reason, name);
    assert.equal(error.isForAgent, true, `${name}: ${error.message}`);
  }
};

test("locking the screen is no stop: nothing works while it lasts, everything after it, without a new request", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups, requests } = await startDesktop(t, { prepare: installCutter });
  const heard = [];
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open((kind) => heard.push(kind));
  cleanups.push(() => driver.close());
  assert.equal(await driver.isLocked(), false);

  showLock(env, true);
  for (const wait of [0, 1500]) {
    await pause(wait);
    await refuseAll(driver, /screen is locked/);
    assert.equal(await driver.isLocked(), true);
  }

  showLock(env, false);
  await pause(1500);
  // A window that opened since: the picture, the list and the person's input all come from the new session.
  const app = spawn("python3", ["-I", "-W", "ignore", "-c", COLOUR_WINDOW, "New", "rgb(120,60,200)"], { env, stdio: "ignore" });
  cleanups.push(() => app.kill());
  await until(() => driver.isLocked().then((isLocked) => !isLocked, () => false), "the unlock");
  await until(async () => (await driver.windows()).some((item) => item.title === "New"), "the new window");
  await until(() => placeOf(driver, PURPLE), "the new window on the picture", 5000);
  // The first call after a lock may be an input as well as a picture.
  await pause(1700);
  for (const first of [() => driver.press("a"), () => driver.move({ x: 200, y: 200 })]) {
    showLock(env, true);
    await assert.rejects(first(), /screen is locked/);
    showLock(env, false);
    await until(() => driver.capture().then(() => true, () => false), "the picture after one more unlock");
    await pause(1700); // inputs are refused just after an unlock, for another reason
  }
  assert.equal(heard.includes("stop"), false);
  assert.equal(requests.accepted, 1, "one sharing request for all the sessions");
  heard.length = 0;
  const person = linuxWaylandDriver({ env, tokenFile });
  await person.open(() => {});
  cleanups.push(() => person.close());
  await person.move({ x: 300, y: 300 });
  await until(() => heard.includes("motion"), "the person's motion");
});

// The centre of the area of one colour, below the top bar; null when it is not on the screen.
async function placeOf(driver, [red, green, blue]) {
  const { widthPx, heightPx, data } = await driver.capture();
  const found = { count: 0, x: 0, y: 0 };
  for (let y = 40; y < heightPx; y += 2) {
    for (let x = 0; x < widthPx; x += 2) {
      const index = (y * widthPx + x) * 4;
      if (Math.abs(data[index] - blue) > 12 || Math.abs(data[index + 1] - green) > 12 || Math.abs(data[index + 2] - red) > 12) continue;
      found.count += 1; found.x += x; found.y += y;
    }
  }
  return found.count > 400 ? { x: Math.round(found.x / found.count), y: Math.round(found.y / found.count) } : null;
}

const PURPLE = [120, 60, 200];
