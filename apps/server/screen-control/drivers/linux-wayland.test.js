// SPDX-License-Identifier: AGPL-3.0-only
// Unit checks need nothing. The real-GNOME tests run with NOYAU_REAL_GNOME=1 only, on a throwaway headless desktop
// (scripts/computer-bench/linux-wayland/headless-session.sh): never the screen of whoever runs the tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { detect, info, linuxWaylandDriver } from "./linux-wayland.js";
import { pickDriver, UNAVAILABLE } from "../drivers.js";
import { ScreenSession } from "../session.js";
import { encodeScreen } from "../image.js";

const SESSION_SCRIPT = fileURLToPath(new URL("../../../../scripts/computer-bench/linux-wayland/headless-session.sh", import.meta.url));
const APPROVE = fileURLToPath(new URL("../../../../scripts/computer-bench/linux-wayland/approve-consent.py", import.meta.url));
const READER = fileURLToPath(new URL("./wayland/reader.py", import.meta.url));
const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const TYPING_PAUSE_MS = 240; // the driver's 250, less what a timer that fires early can take off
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

const HELPER = fileURLToPath(new URL("./wayland/helper.py", import.meta.url));
// The person's own keyboard for the stop shortcut, which the driver refuses to press: the helper without the driver.
async function pressStop({ env, tokenFile }) {
  const helper = spawn("python3", ["-I", "-W", "ignore", HELPER], { env: { ...env, NOYAU_WAYLAND_TOKEN: tokenFile }, stdio: ["pipe", "pipe", "ignore"] });
  let said = "";
  helper.stdout.on("data", (chunk) => { said += chunk; });
  const ask = async (id, op, params = {}) => {
    helper.stdin.write(`${JSON.stringify({ id, op, ...params })}\n`);
    await until(() => said.includes(`"id":${id},"ok":true`), `the person's ${op}`);
  };
  await ask(1, "open");
  const [control, alt, escape] = [0xffe3, 0xffe9, 0xff1b];
  return {
    press: () => ask(2, "keys", { events: [[control, 1], [alt, 1], [escape, 1], [escape, 0], [alt, 0], [control, 0]], gap: 0.004 }),
    close: () => helper.stdin.end(),
  };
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

test("detect: Wayland with accessibility and portal dependencies is available, everything else says why not", () => {
  const wayland = { XDG_SESSION_TYPE: "wayland", DBUS_SESSION_BUS_ADDRESS: "unix:path=/x" };
  assert.deepEqual(detect({ env: wayland, platform: "linux", hasDeps: () => true }), { available: true });
  assert.deepEqual(detect({ env: wayland, platform: "linux", hasDeps: () => false }), { available: false, reason: "wayland-deps" });
  assert.equal(detect({ env: { DISPLAY: ":0" }, platform: "linux", hasDeps: () => true }).reason, "no-display");
  assert.equal(detect({ env: {}, platform: "linux", hasDeps: () => true }).reason, "no-display");
  assert.equal(detect({ env: wayland, platform: "darwin" }).available, false);
  assert.equal(detect({ env: { WAYLAND_DISPLAY: "wayland-0" }, platform: "linux", hasDeps: () => true, hasBus: () => false }).reason, "no-display");
  for (const reason of ["wayland-deps", "wayland-consent"]) assert.ok(info.messages[reason]);
});

test("detect: under Wayland, a desktop other than GNOME is told so, not to install a GNOME extension", () => {
  const pick = (desktop, options = {}) => pickDriver({ platform: "linux", env: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland", DBUS_SESSION_BUS_ADDRESS: "unix:path=/x", ...(desktop ? { XDG_CURRENT_DESKTOP: desktop } : {}) }, hasDeps: () => true, hasSocket: () => true, ...options });
  for (const desktop of ["KDE", "sway", "GNOME-Flashback:Unity"]) {
    const { driver, reason } = pick(desktop);
    assert.equal(driver, null, desktop);
    assert.equal(UNAVAILABLE[reason], "Screen control under Wayland works with GNOME only: sign in to an X11 session.", desktop);
  }
  for (const desktop of ["GNOME", "ubuntu:GNOME", ""]) {
    assert.equal(pick(desktop).driver?.id, "linux-wayland", desktop);
    assert.match(UNAVAILABLE[pick(desktop, { hasDeps: () => false }).reason], /apt/, desktop);
  }
});

test("the script that accepts the sharing request refuses a person's session", { skip: (!fs.existsSync(APPROVE) && "approve-consent.py is not published") || (!has("python3") && "needs python3") }, () => {
  for (const runtime of [undefined, "", "/run/user/1000", "/run/user/1000/nested", "/run/../run/user/1000"]) {
    const env = { PATH: process.env.PATH, ...(runtime === undefined ? {} : { XDG_RUNTIME_DIR: runtime }) };
    assert.throws(() => execFileSync("python3", ["-I", APPROVE, "0"], { env, encoding: "utf8", stdio: "pipe" }), (error) => error.status === 1 && /never on a person's session/.test(error.stderr), String(runtime));
  }
});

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

test("focusWindow: true only once that very window has the keyboard, asked twice at most and never against the person", async (t) => {
  for (const [fake, isFront, asks] of [["focus:1", true, 1], ["focus:2", true, 2], ["focus:3", false, 2], ["focus:person", false, 1], ["focus:gone", false, 1]]) {
    const { driver, keys } = fakeDriver(t, fake);
    await driver.open(() => {});
    assert.equal(await driver.focusWindow(2), isFront, fake);
    assert.equal(keys().length, asks, `${fake}: requests`);
  }
});

test("helper: a check that found nothing out is an error, never a reassuring answer", async (t) => {
  const { driver } = fakeDriver(t);
  await driver.open(() => {});
  for (const check of ["windows", "isLocked", "isPasswordFocused", "isPasswordAsked"]) await assert.rejects(driver[check](), /no answer/, check);
});

test("helper: without the extension, open() refuses and says how to install it", async (t) => {
  const { driver } = fakeDriver(t, "no-extension");
  await assert.rejects(driver.open(() => {}), (error) => error.statusCode === 503 && error.message === info.messages["wayland-extension"]);
  const installer = /bash "([^"]+)"/.exec(info.messages["wayland-extension"])[1];
  assert.ok(fs.existsSync(installer));
});

test("helper: an extension that is there but does not answer is said so, not to be installed", async (t) => {
  const { driver } = fakeDriver(t, "silent-extension");
  await assert.rejects(driver.open(() => {}), (error) => error.statusCode === 503 && error.message === info.messages["wayland-extension-silent"] && !/install/.test(error.message));
});

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A driver whose session a lock has just ended.
async function lockedDriver(t, options = {}) {
  const fake = fakeDriver(t, "", { life: "open", lockRetryMs: 0, quietMs: 0, ...options });
  const heard = [];
  await fake.driver.open((kind) => heard.push(kind));
  fake.live("locked");
  await assert.rejects(fake.driver.capture(), /screen is locked/);
  return { ...fake, heard };
}

test("after a lock: twenty pictures asked for start one helper at most", async (t) => {
  const { driver, live, keys } = await lockedDriver(t, { lockRetryMs: 60_000 });
  for (let count = 0; count < 20; count += 1) await assert.rejects(driver.capture(), (error) => /screen is locked/.test(error.message) && error.isForAgent === true);
  assert.equal(await driver.isLocked(), true);
  assert.equal(keys().length, 1, "none since the first session");
  live("open");
  await assert.rejects(driver.capture(), /screen is locked/, "until the next try");

  const other = await lockedDriver(t);
  const answers = await Promise.allSettled(Array.from({ length: 20 }, () => other.driver.capture()));
  assert.ok(answers.every(({ reason }) => /screen is locked/.test(reason?.message)));
  assert.equal(other.keys().length, 2, "one try for all of them");
  other.live("open");
  assert.equal((await other.driver.capture()).widthPx, 1);
});

test("after a lock: a sharing request turned down is a stop, never asked again", async (t) => {
  const { driver, live, keys, heard } = await lockedDriver(t);
  live("refused");
  await assert.rejects(driver.capture(), /did not accept/);
  live("open");
  for (let count = 0; count < 5; count += 1) await assert.rejects(driver.capture(), /did not accept/);
  assert.equal(keys().length, 2);
  assert.deepEqual(heard, ["stop"]);
});

test("after a lock: nobody waits long for a request, and closing meanwhile leaves nothing to accept", async (t) => {
  const { driver, live, keys } = await lockedDriver(t, { reopenPatienceMs: 300 });
  live("asking");
  await assert.rejects(driver.capture(), (error) => /asks the person again/.test(error.message) && error.isForAgent === true);
  // On a busy machine the answer to the agent comes before the new helper has started: the last line is then the first one's.
  await until(() => keys().length === 2, "the helper that asks the person again");
  const [pid] = keys().at(-1);
  assert.ok(isAlive(pid));
  const waiting = assert.rejects(driver.capture());
  const fromMs = Date.now();
  await driver.releaseAll(); // the core does this first
  assert.ok(Date.now() - fromMs < 1000, "a helper that waits for the person is asked nothing");
  driver.close();
  await until(() => !isAlive(pid), "the end of the helper", 1000);
  await waiting;
  live("open"); // the person accepts after the close
  await pause(200);
  await assert.rejects(driver.capture(), /not open/);
  await assert.rejects(driver.press("a"), /not open/);
  assert.equal(keys().length, 2, "no new helper, and nothing accepted");
});

test("after a lock: inputs are refused at once, never delayed, until the person leaves the keyboard alone", async (t) => {
  const quietMs = 2000; // wide, for a busy machine
  const inputs = (driver) => ({ press: () => driver.press("a"), type: () => driver.type("a"), paste: () => driver.paste("a"), move: () => driver.move({ x: 1, y: 1 }), button: () => driver.button("left", true), wheel: () => driver.wheel("up"), focus: () => driver.focusWindow(1) });
  const { driver, live, keys } = await lockedDriver(t, { quietMs });
  live("open");
  // The input that opens the new session itself is refused too: the core checked before the lock was over.
  await assert.rejects(driver.press("a"), (error) => /has just unlocked/.test(error.message) && error.statusCode === 409 && error.isForAgent === true);
  const sent = keys().length;
  for (const [name, input] of Object.entries(inputs(driver))) {
    const fromMs = Date.now();
    await assert.rejects(input(), /has just unlocked/, name);
    assert.ok(Date.now() - fromMs < quietMs / 2, `${name} did not wait`);
  }
  await driver.button("left", false); // a release always passes
  assert.equal((await driver.capture()).widthPx, 1, "pictures are given");
  assert.equal(keys().length, sent, "nothing was pressed");
  await pause(quietMs);
  for (const input of Object.values(inputs(driver))) await input();
  assert.ok(keys().length > sent);

  const busy = await lockedDriver(t, { quietMs });
  busy.live("person"); // a key 1 s after the new session
  await busy.driver.capture();
  const openedMs = Date.now();
  await until(() => busy.heard.includes("key"), "the person's key, which the core hears", 2000);
  await pause(openedMs + quietMs + 100 - Date.now());
  await assert.rejects(busy.driver.press("a"), /has just unlocked/, "quiet is counted from the person's last input");
  await pause(1100);
  await busy.driver.press("a");
});

test("helper: typing pauses at least every 20 characters, over all the texts in a row", async (t) => {
  const { driver } = fakeDriver(t, "", { life: "open" });
  await driver.open(() => {});
  const timed = async (run) => { const fromMs = performance.now(); await run(); return performance.now() - fromMs; };
  assert.ok(await timed(() => driver.type("a".repeat(41))) >= 2 * TYPING_PAUSE_MS, "two pauses");
  await pause(300);
  assert.ok(await timed(async () => { for (let part = 0; part < 21; part += 1) await driver.type("a"); }) >= TYPING_PAUSE_MS, "one pause over 21 texts");
});

test("helper: the pause comes after a stroke or a paste, never between the core's checks and them", async (t) => {
  const { driver, keys } = fakeDriver(t, "", { life: "open" });
  await driver.open(() => {});
  const last = (letter) => [[letter.charCodeAt(0), 1], [letter.charCodeAt(0), 0]];
  // When it reaches the helper, and when the driver is done, in ms.
  const timesOf = async (run, expected) => {
    const fromMs = performance.now();
    const running = run().then(() => performance.now() - fromMs);
    while (JSON.stringify(keys().at(-1)) !== JSON.stringify(expected) && performance.now() - fromMs < 2000) await pause(5);
    return { sentMs: performance.now() - fromMs, doneMs: await running };
  };
  for (const [name, run, expected] of [["paste", () => driver.paste("text"), "paste"], ["type", () => driver.type("b"), last("b")]]) {
    await pause(300);
    await driver.type("a".repeat(19));
    const twentieth = await timesOf(run, expected);
    assert.ok(twentieth.sentMs < 200 && twentieth.doneMs >= TYPING_PAUSE_MS, `${name}, the 20th: ${JSON.stringify(twentieth)}`);
    await driver.type("c");
    const next = await timesOf(run, expected);
    assert.ok(next.sentMs < 200 && next.doneMs < 200, `${name}, after the pause: ${JSON.stringify(next)}`);
  }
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

test("helper: named keys are keys, and the person's stop shortcut is never pressed", async (t) => {
  const { driver, keys } = fakeDriver(t);
  await driver.open(() => {});
  await driver.press("PrintScreen");
  await driver.press("Control+A");
  assert.deepEqual(keys(), [[[0xff61, 1], [0xff61, 0]], [[0xffe3, 1], [0x61, 1], [0x61, 0], [0xffe3, 0]]]);
  for (const combo of ["Control+Alt+Escape", "Alt+Ctrl+Esc", "Control+Alt+Shift+Escape"]) await assert.rejects(driver.press(combo), /stop shortcut/, combo);
  assert.equal(keys().length, 2, "nothing was pressed");
});

test("helper: one that was replaced neither fails the calls of its successor nor mixes with them", async (t) => {
  const { driver } = fakeDriver(t);
  await driver.open(() => {});
  const cut = driver.capture().then(() => "answered", (error) => error.message);
  await pause(100);
  driver.close();
  const heard = [];
  await driver.open((kind) => heard.push(kind));
  // The first helper ends during this call, with half a picture sent.
  assert.deepEqual(await driver.pointer(), { x: 1, y: 2, mask: 0 });
  assert.match(await cut, /stopped/);
  assert.equal((await driver.capture()).data.toString(), "abcd");
  driver.close();
  await driver.open((kind) => heard.push(kind));
  driver.close(); // this one says "stop" while it ends
  await driver.open((kind) => heard.push(kind));
  await driver.pointer();
  assert.deepEqual(heard, [], "a replaced helper is not heard any more");
});

test("the real driver on a headless GNOME: windows, typing, the person's input told from its own", { skip: skipReason(), timeout: 150_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);

  const heard = [];
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open((kind) => heard.push(kind));
  cleanups.push(() => driver.close());
  const screen = await driver.size();
  assert.ok(screen.widthPx >= 640 && screen.heightPx >= 480);
  const before = await driver.capture();
  assert.equal(before.data.length, before.widthPx * before.heightPx * 4);

  const dialog = spawn("zenity", ["--entry", "--title=Your name"], { env, stdio: ["ignore", "pipe", "ignore"] });
  cleanups.push(() => dialog.kill());
  let answer = "";
  dialog.stdout.on("data", (chunk) => { answer += chunk; });
  const window = await until(async () => (await driver.windows()).find((item) => item.title === "Your name" && item.width > 50 && item.height > 50), "the dialog");
  assert.ok(Number.isInteger(window.id), "the core compares window ids as numbers");
  assert.ok(Number.isInteger(window.x) && Number.isInteger(window.y));
  assert.ok(await driver.focusWindow(window.id));
  await until(async () => (await driver.windows()).find((item) => item.id === window.id)?.isActive, "the dialog to be in front");
  assert.equal(await driver.isPasswordFocused(), false);
  assert.equal(await driver.isLocked(), false);
  const page = await driver.readPage();
  assert.deepEqual(page.controls, [], `GTK 4 gives wrong places, none is passed on: ${JSON.stringify(page)}`);
  assert.match(page.note, /screenshot/);
  assert.equal(page.withoutPlaces, true);
  assert.match(page.text, /\[button\] OK/);

  // Click into the entry, then real typing: a layout character, a character the layout lacks, and Enter.
  heard.length = 0;
  const entry = { x: window.x + Math.round(window.width / 2), y: window.y + Math.round(window.height / 2) };
  await driver.move({ x: entry.x, y: entry.y });
  const arrived = await driver.pointer();
  assert.ok(Math.abs(arrived.x - entry.x) <= 1 && Math.abs(arrived.y - entry.y) <= 1, `the first move of a session arrives: ${JSON.stringify(arrived)}`);
  await driver.button("left", true);
  await driver.button("left", false);
  await pause(400);
  const overview = execFileSync("gdbus", ["call", "--session", "--dest", "org.gnome.Shell", "--object-path", "/org/gnome/Shell", "--method", "org.freedesktop.DBus.Properties.Get", "org.gnome.Shell", "OverviewActive"], { env, encoding: "utf8" });
  assert.match(overview, /false/, "leaving the hot corner does not open the overview");
  await driver.type("Zoé 2026 — ok €", async () => {});
  assert.equal(await driver.fieldValue(), "Zoé 2026 — ok €");
  await driver.press("Control+a");
  await driver.paste("collé ✓");
  assert.equal(await driver.fieldValue(), "collé ✓");
  await driver.press("Control+a");
  await driver.type("Zoé 2026 — ok €\n", async () => {});
  await Promise.race([once(dialog, "close"), pause(10_000)]);
  if (answer.trim() !== "Zoé 2026 — ok €") {
    fs.writeFileSync(path.join(os.tmpdir(), "noyau-wayland-fail.png"), (await encodeScreen(await driver.capture(), { maxWidthPx: 1280, format: "png" })).data);
  }
  assert.equal(answer.trim(), "Zoé 2026 — ok €", `dialog still open: ${dialog.exitCode === null}`);
  assert.deepEqual(heard, [], "the driver's own input is not the person's");
  const after = await driver.capture();
  assert.ok(Buffer.compare(before.data, after.data) !== 0, "the picture changed");

  // Another client of the same desktop stands for the person.
  const person = linuxWaylandDriver({ env, tokenFile });
  await person.open(() => {});
  cleanups.push(() => person.close());
  await person.move({ x: 50, y: 50 });
  await person.move({ x: 90, y: 70 });
  await until(() => heard.includes("motion"), "the person's motion");
  await person.button("left", true);
  await person.button("left", false);
  await until(() => heard.includes("button"), "the person's click");
  await person.press("a");
  await until(() => heard.includes("key"), "the person's key");
  heard.length = 0;
  const keyboard = await pressStop({ env, tokenFile });
  cleanups.push(() => keyboard.close());
  heard.length = 0;
  await keyboard.press();
  await until(() => heard.includes("stop"), "the stop shortcut");

  // The same while the agent types without a pause: that is when the person needs it.
  const long = spawn("zenity", ["--entry", "--title=Long"], { env, stdio: "ignore" });
  cleanups.push(() => long.kill());
  await until(async () => (await driver.windows()).find((item) => item.title === "Long" && item.isActive), "the long text's dialog");
  // GNOME sends what is done in a window straight to that window: the extension must hear it all the same.
  const long1 = (await driver.windows()).find((item) => item.title === "Long");
  const inside = { x: long1.x + Math.round(long1.width / 2), y: long1.y + 30 };
  await pause(300);
  heard.length = 0;
  await person.move(inside);
  await person.move({ x: inside.x + 20, y: inside.y });
  await until(() => heard.includes("motion"), "the person's motion over a window");
  assert.deepEqual([...new Set(heard)], ["motion"], "a motion is no key: the core lets a small one pass");
  await person.button("left", true);
  await person.button("left", false);
  await until(() => heard.includes("button"), "the person's click in a window");
  await pause(300);
  heard.length = 0;
  await person.press("a");
  await until(() => heard.includes("key"), "the person's key in a window");
  await pause(300);
  heard.length = 0;
  let typed = 0;
  let stoppedAt = 0;
  const typing = driver.type("n".repeat(3000), async () => { typed += 1; if (heard.includes("stop")) { stoppedAt = typed; throw new Error("stopped"); } });
  const outcome = typing.then(() => "typed it all", (error) => error.message);
  await until(() => typed > 40, "the agent to type");
  assert.deepEqual(heard, [], "what the agent types is not the person's");
  await person.move(inside);
  await until(() => heard.includes("motion"), "the person's mouse over the window the agent types in");
  const again = await pressStop({ env, tokenFile });
  cleanups.push(() => again.close());
  await again.press();
  assert.equal(await outcome, "stopped");
  assert.ok(stoppedAt > 40 && stoppedAt < 3000, `stopped at ${stoppedAt}`);
  long.kill();
  await person.move({ x: 90, y: 70 });
  const point = await driver.pointer();
  assert.ok(Math.abs(point.x - 90) <= 1 && Math.abs(point.y - 70) <= 1);

  // A session restored from its token (no second consent) still pastes what the layout lacks.
  const second = spawn("zenity", ["--entry", "--title=Second"], { env, stdio: ["ignore", "pipe", "ignore"] });
  cleanups.push(() => second.kill());
  let secondAnswer = "";
  second.stdout.on("data", (chunk) => { secondAnswer += chunk; });
  const secondWindow = await until(async () => (await person.windows()).find((item) => item.title === "Second" && item.width > 50), "the second dialog");
  await person.focusWindow(secondWindow.id);
  await until(async () => (await person.windows()).find((item) => item.id === secondWindow.id)?.isActive, "the second dialog in front");
  await person.type("é—ok\n", async () => {});
  await Promise.race([once(second, "close"), pause(6000)]);
  assert.equal(secondAnswer.trim(), "é—ok");

  // The core's session over this driver: a screenshot and a window list.
  const session = await new ScreenSession({ sessionId: "noyau-agent-wayland", driver: linuxWaylandDriver({ env, tokenFile }), mode: "autonomous" }).start();
  cleanups.push(() => session.close());
  assert.ok((await session.screenshot()).data.length > 1000);
});

// A full screen window that changes its title when it is pressed: what the banner covers must still be clickable.
const PRESSED_WINDOW = `
import gi
gi.require_version("Gtk", "4.0")
from gi.repository import GLib, Gtk
Gtk.init()
window = Gtk.Window(title="Under")
window.set_child(Gtk.Box())
click = Gtk.GestureClick(); click.connect("pressed", lambda *_: window.set_title("Under pressed")); window.get_child().add_controller(click)
window.get_child().set_hexpand(True); window.get_child().set_vexpand(True)
window.fullscreen(); window.present()
GLib.MainLoop().run()
`;

test("the banner shows over a full screen window, is in no window list, lets the click through and goes with the session", { skip: skipReason(), timeout: 120_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const under = spawn("python3", ["-I", "-W", "ignore", "-c", PRESSED_WINDOW], { env, stdio: "ignore" });
  cleanups.push(() => under.kill());
  const full = await until(async () => (await driver.windows()).find((item) => item.title === "Under" && item.width > 600), "the full screen window");
  await pause(1000);
  const middle = { x: Math.round((await driver.size()).widthPx / 2), y: 10 };
  // Blue, green, red of a point of the banner's own background, above its words.
  const colour = async () => [...(await driver.capture({ x: middle.x, y: 2, width: 1, height: 1 })).data.subarray(0, 3)].join(",");
  const before = await colour();
  driver.banner({ name: "Ada" });
  await until(async () => await colour() === "35,31,31", `the banner on the picture, was ${before}`);
  if (process.env.BANNER_CAPTURE) fs.writeFileSync(process.env.BANNER_CAPTURE, (await driver.capture()).data);
  assert.deepEqual((await driver.windows()).map((item) => item.title), ["Under"]);
  await driver.move(middle);
  await driver.button("left", true);
  await driver.button("left", false);
  await until(async () => (await driver.windows()).find((item) => item.id === full.id)?.title === "Under pressed", "the click under the banner");
  driver.banner(null);
  await until(async () => await colour() === before, "the banner taken down");
  driver.banner({ name: "Ada" });
  await until(async () => await colour() === "35,31,31", "the banner back");
  driver.close();
  const next = linuxWaylandDriver({ env, tokenFile });
  await next.open(() => {});
  cleanups.push(() => next.close());
  await until(async () => [...(await next.capture({ x: middle.x, y: 2, width: 1, height: 1 })).data.subarray(0, 3)].join(",") === before, "no banner left after the session ended");
});

test("the first click of a session lands", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const form = spawn("zenity", ["--forms", "--title=Two fields", "--text=Fill", "--add-entry=First", "--add-entry=Second"], { env, stdio: ["ignore", "pipe", "ignore"] });
  cleanups.push(() => form.kill());
  let answer = "";
  form.stdout.on("data", (chunk) => { answer += chunk; });
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const place = await until(async () => (await driver.windows()).find((item) => item.title === "Two fields" && item.width > 50 && item.isActive), "the form in front");
  await pause(500);
  // The first field has the focus: only a click that lands sends the text to the second one. Places seen on a capture of this form.
  const at = (x, y) => ({ x: Math.round(place.x + place.width * x), y: Math.round(place.y + place.height * y) });
  await driver.move(at(0.61, 0.61));
  await driver.button("left", true);
  await driver.button("left", false);
  await pause(200);
  await driver.type("here");
  await driver.move(at(0.72, 0.84));
  await driver.button("left", true);
  await driver.button("left", false);
  await Promise.race([once(form, "close"), pause(5000)]);
  assert.equal(answer.trim(), "|here");
});

test("windows come topmost first, and those not on the screen say so", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  for (const [name, keys] of [["always-on-top", "['<Super>u']"], ["minimize", "['<Super>j']"], ["move-to-workspace-right", "['<Super>k']"]]) execFileSync("gsettings", ["set", "org.gnome.desktop.wm.keybindings", name, keys], { env });
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const COLOURS = { First: [255, 0, 0], Second: [0, 255, 0], Third: [0, 0, 255] };
  const show = async (title) => {
    const app = spawn("python3", ["-I", "-W", "ignore", "-c", COLOUR_WINDOW, title, `rgb(${COLOURS[title]})`], { env, stdio: "ignore" });
    cleanups.push(() => app.kill());
    const { id } = await until(async () => (await driver.windows()).find((item) => item.title === title), title);
    assert.equal(await driver.focusWindow(id), true, `${title} in front`);
    assert.equal((await driver.windows()).find((item) => item.id === id).isActive, true, title);
    return id;
  };
  const seen = async () => (await driver.windows()).map((item) => `${item.title}${item.isActive ? " active" : ""}${item.isMinimized ? " hidden" : ""}`).join(", ");
  // The picture has the last word: where all the windows overlap, it shows the colour of the first one of the list.
  const shown = async () => {
    const windows = await driver.windows();
    const x = Math.round((Math.max(...windows.map((item) => item.x)) + Math.min(...windows.map((item) => item.x + item.width))) / 2);
    const y = Math.round((Math.max(...windows.map((item) => item.y)) + Math.min(...windows.map((item) => item.y + item.height))) / 2);
    assert.ok(windows.every((item) => x > item.x && x < item.x + item.width && y > item.y && y < item.y + item.height), `they overlap: ${JSON.stringify(windows)}`);
    const { data } = await driver.capture({ x, y, width: 1, height: 1 });
    return Object.keys(COLOURS).find((title) => COLOURS[title].every((value, index) => Math.abs(value - data[2 - index]) < 30)) || `colour ${[...data]}`;
  };
  const becomes = async (expected) => {
    await until(async () => await seen() === expected, expected, 5000).catch(() => {});
    assert.equal(await seen(), expected);
    const top = expected.split(/[ ,]/)[0];
    await until(async () => await shown() === top, top, 3000).catch(() => {});
    assert.equal(await shown(), top, "on the picture");
  };

  await show("First");
  await show("Second");
  await becomes("Second active, First");
  const first = (await driver.windows()).find((item) => item.title === "First").id;
  await driver.focusWindow(first);
  await becomes("First active, Second");
  await driver.press("Meta+u");
  await show("Third");
  await becomes("First, Third active, Second"); // First stays on top, Third has the keys
  await driver.press("Meta+j");
  await until(async () => (await driver.windows()).find((item) => item.title === "Third").isMinimized, "Third to be reduced", 5000);
  assert.equal(await driver.focusWindow(first), true);
  assert.equal((await driver.windows()).find((item) => item.id === first).isActive, true, "First in front again");
  assert.equal(await driver.focusWindow(999_999), false, "a window that is not open");
  await driver.press("Meta+k"); // First goes to the next workspace, and the screen with it
  await until(async () => (await driver.windows()).find((item) => item.title === "Second").isMinimized, "Second to be out of sight", 5000);
  assert.equal((await driver.windows()).find((item) => item.id === first).isMinimized, false);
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

// password() of reader.py on stand-in trees, with a stand-in for the accessibility library: no desktop and no python3-gi needed.
const PASSWORD_RULE = `
import importlib.util, json, sys, types
class Names(type):
    def __getattr__(cls, name): return name
Atspi = types.SimpleNamespace(init=lambda: None, set_timeout=lambda *_: None, Role=Names("Role", (), {}), StateType=Names("StateType", (), {}))
gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
gi.repository = types.ModuleType("gi.repository"); gi.repository.Atspi = Atspi
sys.modules.update({"gi": gi, "gi.repository": gi.repository})
spec = importlib.util.spec_from_file_location("reader", sys.argv[1])
reader = importlib.util.module_from_spec(spec); spec.loader.exec_module(reader)

class Node:
    def __init__(self, role, *children, focused=False, broken=False): self.role, self.children, self.is_focused, self.broken = role, children, focused, broken
    def get_role(self): return self.role
    def get_child_count(self):
        if self.broken: raise RuntimeError("gone")
        return len(self.children)
    def get_child_at_index(self, index): return self.children[index]
    def get_state_set(self): return types.SimpleNamespace(contains=lambda state: state == "FOCUSED" and self.is_focused)

def answer(window, named, limit=None):
    reader.frames, reader.front, reader.focused = (lambda: []), (lambda _: (None, window)), (lambda _: named)
    reader.PASSWORD_NODES = limit or 20000
    try: return reader.password()
    except RuntimeError as error: return "failed: " + str(error)

secret, text = Node("PASSWORD_TEXT", focused=True), Node("ENTRY", focused=True)
around_secret, around_text = Node("DOCUMENT_WEB", secret, focused=True), Node("DOCUMENT_WEB", text, focused=True)
quiet = Node("DOCUMENT_WEB", Node("ENTRY"), focused=True)
print(json.dumps({
    "names the password field": answer(around_secret, [secret]),
    "names the document around a password field": answer(Node("FRAME", around_secret), [around_secret]),
    "names a text field": answer(around_text, [around_text, text]),
    "names the document around a text field": answer(around_text, [around_text]),
    "names nothing, password field": answer(around_secret, None),
    "document with nothing focused inside": answer(quiet, [quiet]),
    "too large to read": answer(Node("FRAME", *[Node("LABEL") for _ in range(50)], secret), None, 20),
    "part that does not answer": answer(Node("FRAME", Node("PANEL", broken=True)), None),
}))
`;

test("password(): the field is found inside what the application names, and a partial reading is a failure", { skip: !has("python3") && "needs python3" }, () => {
  const answers = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", PASSWORD_RULE, READER], { encoding: "utf8" }));
  assert.deepEqual(answers, {
    "names the password field": "password",
    "names the document around a password field": "password",
    "names a text field": "other",
    "names the document around a text field": "other",
    "names nothing, password field": "password",
    "document with nothing focused inside": "none",
    "too large to read": "failed: the window in front has too much to read to find the focus",
    "part that does not answer": "failed: part of the window in front did not say what has the focus",
  });
});

// The menus of a window, with the parent of one entry that never answers.
const MENU_RULE = `
import importlib.util, json, sys, time, types
class Names(type):
    def __getattr__(cls, name): return name
class Roles(type):
    def __getattr__(cls, name): return types.SimpleNamespace(value_nick=name.lower().replace("_", "-"))
clock = {"s": 0.0}
time.monotonic = lambda: clock["s"]
Atspi = types.SimpleNamespace(init=lambda: None, set_timeout=lambda *_: None, Role=Roles("Role", (), {}), StateType=Names("StateType", (), {}), CoordType=Names("CoordType", (), {}))
gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
gi.repository = types.ModuleType("gi.repository"); gi.repository.Atspi = Atspi
sys.modules.update({"gi": gi, "gi.repository": gi.repository})
spec = importlib.util.spec_from_file_location("reader", sys.argv[1])
reader = importlib.util.module_from_spec(spec); spec.loader.exec_module(reader)
class Node:
    def __init__(self, role, name, *children):
        self.role, self.name, self.children, self.parent = role, name, children, None
        for child in children: child.parent = self
    def get_role(self): return getattr(Atspi.Role, self.role)
    def get_name(self): return self.name
    def get_child_count(self): return len(self.children)
    def get_child_at_index(self, index): return self.children[index]
    def get_state_set(self): return types.SimpleNamespace(contains=lambda state: state in ("SHOWING", "VISIBLE"))
    def get_extents(self, _): return types.SimpleNamespace(x=10, y=10, width=60, height=20)
    def get_toolkit_name(self): return "fake"
    def get_parent(self):
        if self.name != busy: return self.parent
        clock["s"] += 1.6
        return None
said = {}
for busy in ("", "File", "New"):
    clock["s"] = 0.0
    del reader.SILENT[:]
    window = Node("FRAME", "Note", Node("MENU_BAR", "", Node("MENU", "File", Node("MENU_ITEM", "New"))), Node("PANEL", "", Node("MENU", "Account")))
    reader.frames, reader.proven = (lambda: []), (lambda _: (window, window, (False, 0, 0)))
    page = reader.read_page()
    said[busy or "all answer"] = [[[item["label"], bool(item.get("inMenu"))] for item in page["controls"]], page.get("isPartial", False), "note" in page]
print(json.dumps(said))
`;

test("reader: the menus are listed, and an entry left out because its parent did not answer is told", { skip: !has("python3") && "needs python3" }, () => {
  assert.deepEqual(JSON.parse(execFileSync("python3", ["-I", "-B", "-c", MENU_RULE, READER], { encoding: "utf8" })), {
    "all answer": [[["File", false], ["New", true]], false, false],
    File: [[["New", true]], true, true],
    New: [[["File", false]], true, true],
  });
});

const LIST_RULE = MENU_RULE.slice(0, MENU_RULE.indexOf("said = {}")) + `
busy = None
def told(*children, app="Google Chrome"):
    window = Node("FRAME", "Shop", *children)
    reader.frames, reader.proven = (lambda: []), (lambda _: (Node("APPLICATION", app), window, (False, 0, 0)))
    page = reader.read_page()
    return [page.get("hasOpenList", False), [item["tag"] for item in page["controls"] if item.get("inBrowserList")]]
entries = lambda: Node("LIST_BOX", "Entries", Node("LIST_ITEM", "Noyau Shop Paris"))
print(json.dumps([told(Node("DOCUMENT_WEB", ""), Node("FRAME", "", entries())), told(Node("DOCUMENT_WEB", "", Node("SECTION", "", entries()))), told(Node("PANEL", "", entries()), app="Files"), told(Node("PANEL", "", entries()), Node("DOCUMENT_WEB", ""), app="Mail")]))
`;

test("reader: a list of the browser open over the page is told, not one of the page nor of another application", { skip: !has("python3") && "needs python3" }, () => {
  assert.deepEqual(JSON.parse(execFileSync("python3", ["-I", "-B", "-c", LIST_RULE, READER], { encoding: "utf8" })), [[true, ["listbox", "listitem"]], [false, []], [false, []], [false, []]]);
});

// An open menu is a surface of its own: what it holds has another gap between its two places than its window has.
const SURFACE_RULE = MENU_RULE.slice(0, MENU_RULE.indexOf("said = {}")).replace("def get_extents(self, _): return types.SimpleNamespace(x=10, y=10, width=60, height=20)", `def get_extents(self, kind):
        moved = getattr(self, "gap", 0) if kind == "SCREEN" else 0
        return types.SimpleNamespace(x=10 + moved, y=10, width=60, height=20)
    def get_process_id(self): return 1`) + `
busy = None
def on_top(node):
    node.gap = 27
    for child in node.children: on_top(child)
    return node
def page_of(app, window, is_relative=True):
    del reader.SILENT[:]
    reader.frames, reader.proven = (lambda: []), (lambda _: (app, window, (True, 100, 200) if is_relative else (False, 0, 0)))
    page = reader.read_page()
    return [[[item["label"], item["x"], item["y"]] for item in page["controls"]], page["text"], page.get("isPartial", False), page.get("note") == reader.UNPLACED, page.get("unplaced")]
def note(*more): return Node("FRAME", "Note", Node("MENU_BAR", "", Node("MENU", "File", *more)), Node("PANEL", "", Node("BUTTON", "Save")))
entry = lambda: on_top(Node("MENU_ITEM", "New"))
said = {}
window = note(); said["closed"] = page_of(Node("APPLICATION", "app", window), window)
window = note(entry()); said["menu open"] = page_of(Node("APPLICATION", "app", window), window)
said["value there"] = reader.value_at(120, 220)
window = note(entry()); said["X11 window"] = page_of(Node("APPLICATION", "app", window), window, False)
window = note(); said["bubble"] = page_of(Node("APPLICATION", "app", window), Node("FRAME", "Note", window, on_top(Node("PANEL", "", Node("BUTTON", "Never")))))
window = note(); said["right click"] = page_of(Node("APPLICATION", "app", window, Node("WINDOW", "", Node("MENU", "", Node("MENU_ITEM", "Copy")))), window)
window = Node("FRAME", "Web", Node("DOCUMENT_WEB", "", Node("MENU", "", Node("MENU_ITEM", "Reply")))); said["web menu"] = page_of(Node("APPLICATION", "app", window), window)
print(json.dumps(said))
`;

test("reader: what an open menu or bubble holds is told without a place, everything else keeps its own", { skip: !has("python3") && "needs python3" }, () => {
  const [file, save] = [["File", 140, 220], ["Save", 140, 220]];
  assert.deepEqual(JSON.parse(execFileSync("python3", ["-I", "-B", "-c", SURFACE_RULE, READER], { encoding: "utf8" })), {
    closed: [[file, save], "", false, false, null],
    "menu open": [[file, save], "[menuitem] New", true, true, ["New"]],
    "value there": "",
    "X11 window": [[["File", 40, 20], ["Save", 40, 20], ["New", 67, 20]], "", false, false, null],
    bubble: [[file, save], "[button] Never", false, true, ["Never"]],
    "right click": [[file, save], "[menuitem] Copy", true, true, ["Copy"]],
    "web menu": [[["Reply", 140, 220]], "", false, false, null],
  });
});

// Applications that no longer answer, for good or for one call, on a clock the test moves. Measured on a stopped program: such a
// call raises nothing, it answers like an empty element once the limit that reader.py set is over.
const FROZEN_RULE = `
import importlib.util, json, os, sys, time, types
class Names(type):
    def __getattr__(cls, name): return name
clock, limit, calls = {"s": 0.0}, {"ms": 15000}, {"count": 0, "busy": 0, "pace": 0}
time.monotonic = lambda: clock["s"]
def set_timeout(ms, startup_ms): limit["ms"] = ms if startup_ms == -1 else 15000
class Node:
    def __init__(self, role, name, *children, pid=0, states=(), frozen=False, slow=0, text="", box=(0, 0, 1000, 700)): self.role, self.name, self.children, self.pid, self.states, self.frozen, self.slow, self.text, self.box = role, name, children, pid, states, frozen, slow, text, box
    def ask(self, value, nothing):
        calls["count"] += 1
        is_silent = self.frozen or calls["count"] == calls["busy"]
        clock["s"] += limit["ms"] / 1000 if is_silent else self.slow or calls["pace"]
        return nothing if is_silent else value
    def get_name(self): return self.ask(self.name, "")
    def get_role(self): return self.ask(self.role, "INVALID")
    def get_role_name(self): return self.ask(self.role, "")
    def get_process_id(self): return self.pid # the bus answers this one
    def get_child_count(self): return self.ask(len(self.children), -1)
    def get_child_at_index(self, index): return self.ask(self.children[index], None)
    def get_state_set(self): return types.SimpleNamespace(contains=lambda state, states=self.ask(self.states, ()): state in states)
    def get_extents(self, _):
        x, y, width, height = self.ask(self.box, (0, 0, 0, 0))
        return types.SimpleNamespace(x=x, y=y, width=width, height=height)
    def get_toolkit_name(self): return self.ask("fake", "")
    def get_collection_iface(self): return types.SimpleNamespace(get_matches=lambda *_: self.ask([node for node in self.all() if "FOCUSED" in node.states], [])) if has_collection else None
    def all(self): return [self] + [node for child in self.children for node in child.all()]
def app(pid, name, title, field, frozen=False): return Node("application", name, Node("frame", title, *[Node("LABEL", "row") for _ in range(1000 if frozen == "long" else 0)], Node(field, "field", states=("FOCUSED", "SHOWING", "VISIBLE"), frozen=frozen == "field"), states=("ACTIVE",), slow=0.002 if frozen == "long" else 0), pid=pid, frozen=frozen is True)
def console(pid, title, text, box, states=()): # the element shown is read last, inside others that carry a name
    return Node("application", "Console", Node("frame", title, *[Node("PANEL", "", box=(500, 500, 5, 5)) for _ in range(8)], Node("PANEL", "Keys", Node("LABEL", "", text=text, box=box), box=(0, 0, 400, 100)), states=states), pid=pid)
def answer(args, front, frozen=0, shell="ENTRY", busy=0, how=True, collection=False, pace=0, consoles=None, listed=0, renamed=False):
    global has_collection
    has_collection = collection
    clock["s"], limit["ms"] = 0.0, 15000
    names = ((1, "Chromium", "Shop", "ENTRY"), (2, "Bank", "Bank", "PASSWORD_TEXT"), (3, "Notes", "Notes", "ENTRY"), (4, "gnome-shell", "Main stage", shell))
    apps = Node("desktop", "main", *(consoles or [])[listed:], *[app(*item, frozen=how if item[0] == frozen else False) for item in names])
    if renamed: # the window in front says neither its title, nor its size, nor that it is active
        frame = apps.children[2].children[0]
        frame.name, frame.box, frame.states = "", (0, 0, 10, 10), ()
    desktop = types.SimpleNamespace(get_child_count=lambda: len(apps.children), get_child_at_index=lambda index: apps.children[index]) # the registry's list, not an application's
    Atspi = types.SimpleNamespace(init=lambda: None, set_timeout=set_timeout, get_desktop=lambda _: desktop, Role=Names("Role", (), {}), StateType=Names("StateType", (), {}), CoordType=Names("CoordType", (), {}), Text=types.SimpleNamespace(get_text=lambda node, *_: node.ask(node.text, ""), get_character_count=lambda node: node.ask(len(node.text), -1)),
        CollectionMatchType=Names("Match", (), {}), CollectionSortOrder=Names("Sort", (), {}), StateSet=types.SimpleNamespace(new=lambda *_: None), MatchRule=types.SimpleNamespace(new=lambda *_: None))
    gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
    gi.repository = types.ModuleType("gi.repository"); gi.repository.Atspi = Atspi
    sys.modules.update({"gi": gi, "gi.repository": gi.repository})
    os.environ["NOYAU_SHELL_WINDOWS"] = json.dumps([{"title": title, "app": name.lower(), "pid": pid, "x": 0, "y": 0, "width": 1000, "height": 700, "isActive": pid == front} for pid, name, title, _ in names[:3]] + [{"title": item.children[0].name, "app": "console", "pid": item.pid, "x": 0, "y": 0, "width": 1000, "height": 700, "isActive": index == 0 and item.pid == front} for index, item in enumerate(consoles or [])])
    spec = importlib.util.spec_from_file_location("reader", sys.argv[1])
    reader = importlib.util.module_from_spec(spec); spec.loader.exec_module(reader)
    calls["count"], calls["busy"], calls["pace"] = 0, busy, pace
    try: said = reader.main(args)
    except Exception as error: said = "failed: " + str(error)
    return "cut by the helper" if clock["s"] >= 14 else said
def one_call_busy(front, shell, collection):
    """What is said when each call in turn, and only that one, runs out of time."""
    answer(["password"], front, shell=shell, collection=collection)
    total, said = calls["count"], {}
    for busy in range(1, total + 1):
        what = answer(["password"], front, shell=shell, busy=busy, collection=collection).split(":")[0]
        said[what] = said.get(what, 0) + 1
    return sorted(said), total
KEY, SMALLER = (5, 5, 300, 60), (10, 10, 50, 15)
def value(front=5, others=(), states=(), **more):
    said = answer(["value", "20", "20"], front, consoles=[console(5, "Keys", "sk-right", KEY, states), *others], **more)
    return json.loads(said)["value"] if said.startswith("{") else said
def values_busy():
    value()
    return sorted({value(busy=busy) for busy in range(1, calls["count"] + 1)})
PACES = [step / 100 for step in range(0, 60, 2)]
print(json.dumps({
    "values": {
        "each call busy in turn": values_busy(),
        "slower and slower": sorted({value(pace=pace) for pace in PACES}),
        "a hidden window has a smaller element there": value(others=[console(6, "Hidden", "sk-hidden", SMALLER)]),
        "a hidden window of the same program and title": value(others=[console(5, "Keys", "sk-hidden", SMALLER)], states=("ACTIVE",)),
        "the same, and neither says it is active": value(others=[console(5, "Keys", "sk-hidden", SMALLER)]),
        "the same, and only the hidden one is exposed": value(others=[console(5, "Keys", "sk-hidden", SMALLER)], listed=1),
        "no window in front": value(front=0),
        "another application frozen": value(frozen=3),
    },
    "slow": {name: sorted({answer(["password"], front, shell=shell, pace=pace).split(":")[0].replace("cut by the helper", "failed") for pace in PACES}) for name, front, shell in (("password in front", 2, "ENTRY"), ("GNOME asks over a text field", 1, "PASSWORD_TEXT"))},
    "answers": {
        "nothing frozen": answer(["password"], 2),
        "another one frozen, browser in front": answer(["password"], 1, 3),
        "another one frozen, password in front": answer(["password"], 2, 3),
        "password window frozen in front": answer(["password"], 2, 2),
        "a long list that answers, 2 ms per row": answer(["password"], 2, 2, how="long"),
        "password field alone frozen": answer(["password"], 2, 2, how="field"),
        "GNOME asks for a password over a text field": answer(["password"], 1, shell="PASSWORD_TEXT"),
        "GNOME has the focus elsewhere": answer(["password"], 1),
        "GNOME itself frozen": answer(["password"], 1, 4),
        "front window under another name, another one active": answer(["password"], 3, renamed=True),
        "page of a frozen window": answer([], 2, 2),
        "frozen window by its title": answer(["read", "Bank"], 1, 2),
    },
    "browsers": {"another one frozen": json.loads(answer(["windows"], 1, 3)), "browser frozen": json.loads(answer(["windows"], 1, 1))},
    "busy": {f"{name}, {'one call for the focus' if collection else 'element by element'}": one_call_busy(front, shell, collection)
        for name, front, shell in (("password in front", 2, "ENTRY"), ("GNOME asks over a text field", 1, "PASSWORD_TEXT")) for collection in (False, True)},
}))
`;

test("reader: an application that does not answer, for good or for one call, never makes a password or a value look like something else", { skip: !has("python3") && "needs python3" }, () => {
  const { values, slow, answers, browsers, busy } = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", FROZEN_RULE, READER], { encoding: "utf8" }));
  const silent = "failed: the window in front did not say what has the focus";
  assert.deepEqual(answers, {
    "nothing frozen": "password",
    "another one frozen, browser in front": "other",
    "another one frozen, password in front": "password",
    "password window frozen in front": silent,
    "a long list that answers, 2 ms per row": "password",
    "password field alone frozen": "failed: part of the window in front did not say what has the focus",
    "GNOME asks for a password over a text field": "password",
    "GNOME has the focus elsewhere": "other",
    "GNOME itself frozen": "failed: an application did not answer: it may be GNOME asking for a password",
    "front window under another name, another one active": silent,
    "page of a frozen window": '{"note": "The window did not answer: use screenshots."}',
    "frozen window by its title": '{"note": "The window did not answer: use screenshots."}',
  });
  assert.deepEqual(values, {
    "each call busy in turn": ["", "sk-right"],
    "slower and slower": ["", "cut by the helper", "sk-right"], // cut: the driver then gives no value
    "a hidden window has a smaller element there": "sk-right",
    "a hidden window of the same program and title": "sk-right",
    "the same, and neither says it is active": "",
    "the same, and only the hidden one is exposed": "",
    "no window in front": "",
    "another application frozen": "sk-right",
  });
  for (const [name, said] of Object.entries(slow)) assert.deepEqual(said, ["failed", "password"], name);
  for (const [name, { windows }] of Object.entries(browsers)) assert.deepEqual(windows.map((item) => [item.title, item.active]), [["Shop", true]], name);
  for (const [name, [said, total]] of Object.entries(busy)) {
    assert.ok(total > 10, `${name}: ${total} calls`);
    assert.deepEqual(said, ["failed", "password"], name);
  }
});

// The helper without GNOME: a picture received while unlocked, then asked for once the shell says locked, or no longer answers.
const LOCKED_RULE = `
import importlib.util, json, os, sys, tempfile, threading, types
class GLibError(Exception):
    def matches(self, _, code): return str(self) == code
gi = types.ModuleType("gi"); gi.require_version = lambda *_: None
gi.repository = types.ModuleType("gi.repository")
gi.repository.GLib = types.SimpleNamespace(Error=GLibError, Variant=lambda *_: None)
gi.repository.Gio = types.SimpleNamespace(DBusError=types.SimpleNamespace(get_remote_error=str), io_error_quark=lambda: 0, IOErrorEnum=types.SimpleNamespace(TIMED_OUT="timeout"), DBusCallFlags=types.SimpleNamespace(NONE=0))
gi.repository.Gst = types.SimpleNamespace(MessageType=types.SimpleNamespace(ERROR=1, EOS=2))
sys.modules.update({"gi": gi, "gi.repository": gi.repository})
spec = importlib.util.spec_from_file_location("helper", sys.argv[1])
module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
said = []
module.send = lambda reply, *_: said.append(reply)

def ask(state, op, **request):
    sent, asked = [], []
    helper = module.Helper.__new__(module.Helper)
    helper.has_ended, helper.ended_by_lock = False, False
    helper.end_lock, helper.why_ended, helper.frame_lock = threading.Lock(), threading.Event(), threading.Lock()
    helper.last_own, helper.held_keys, helper.held_buttons = {"key": 0.0, "button": 0.0}, set(), set()
    helper.frame = (b"\\0" * 16, 2, 2)  # received before the lock
    helper.pipeline = types.SimpleNamespace(get_bus=lambda: types.SimpleNamespace(pop_filtered=lambda _: None))
    helper.portal = types.SimpleNamespace(notify=lambda method, *_: sent.append(method), close=lambda: None, clipboard=False)
    helper._is_lock = lambda: state == "locked"
    helper._open_shell = lambda: False
    def shell(method, args=None):
        asked.append(method)
        if state == "extension gone":
            raise GLibError("org.freedesktop.DBus.Error.UnknownObject")
        return (state == "locked",)
    helper._shell_send = shell
    # Read while unlocked: the lock comes before the answer is given.
    helper.windows = lambda: ["a title"]
    helper.field_value = lambda: "a text"
    helper.reader = lambda *_: "a text"
    if op == "read":
        said.clear()
        for name in ("windows", "field", "password", "page", "browsers", "readpage", "value", "power"):
            module.answer(helper, {"id": 1, "op": name, "x": 1, "y": 1})
        return [bool(reply["ok"]) for reply in said if "id" in reply]
    try:
        done = helper.capture(None)[2] if op == "capture" else module.handle(helper, {"op": op, **request})
        return ["picture" if op == "capture" else "done", sent]
    except Exception as error:
        return ["refused", sent]

# No word that the lock screen comes: the end of the sharing at a lock is then the person's stop.
def unheard_lock():
    helper = module.Helper.__new__(module.Helper)
    helper.locking_at = helper.share_ended_at = float("-inf")
    helper._screen_saver_active = lambda: True
    module.LOCK_KNOWN_S = 0
    return helper._is_lock()

# version None: the extension reacts to no ticket; reacts_to: the first ticket it notices; use: what the driver does with it.
def accepts(version, reacts_to=1, use=lambda helper: helper._open_shell(module.SHELL_OPEN_S)):
    secrets_seen, tickets, knocks = [], [], []
    module.SHELL_OPEN_S, module.TICKET_TRY_S = 0 if version in (None, "timeout", "org.freedesktop.DBus.Error.NoReply") else 60, 0  # nothing here depends on the clock
    module.GLib.Variant = lambda _, value: value
    def shell(method, args=None, *_):
        if len(secrets_seen) > 5:
            raise RuntimeError("too many tickets")
        if method != "Open":
            raise GLibError(version if version == "timeout" else "org.freedesktop.DBus.Error.UnknownObject")
        if args[0] not in secrets_seen:
            secrets_seen.append(args[0])
            tickets.append([open(os.path.join(folder, name)).read() for name in os.listdir(folder)] == [args[0]])
        if version == "refuses":
            raise GLibError("org.noyau.ScreenControl.Error.AccessDenied")
        if isinstance(version, str):
            raise GLibError(version)
        if version is None or len(secrets_seen) < reacts_to:
            raise GLibError("org.freedesktop.DBus.Error.UnknownObject")
        return (version,)
    with tempfile.TemporaryDirectory() as runtime:
        folder = os.path.join(runtime, "noyau-screen-bus")
        os.mkdir(folder, 0o700)
        module.GLib.get_user_runtime_dir = lambda: runtime
        helper = module.Helper.__new__(module.Helper)
        helper.shell_lock = threading.Lock()
        def bus_call(name, *_):
            if name == "org.gnome.ScreenSaver":
                raise GLibError("timeout")
            return types.SimpleNamespace(unpack=lambda: ("bus",))
        helper.bus = types.SimpleNamespace(call_sync=bus_call, emit_signal=lambda *said: knocks.append(len(os.listdir(folder)) if said[3] == "Knock" else 0))
        helper._shell_send = shell
        helper._on_sharing_ended = lambda: None
        helper.refuse_after_end = lambda: None
        try:
            result = use(helper)
        except Exception as error:
            result = str(error)
        return {"open": result, "tickets": len(secrets_seen), "alone": all(tickets), "isTold": knocks == [1] * len(secrets_seen), "left": len(os.listdir(folder))}

print(json.dumps({"current": accepts(6), "version5": accepts(5), "version4": accepts(4), "unheardLock": unheard_lock(), "older": accepts(3), "refuses": accepts("refuses"), "late": accepts(6, 3), "never": accepts(None)["open"],
    "busy": [accepts(reply) for reply in ("timeout", "org.freedesktop.DBus.Error.NoReply")], "busyOpen": accepts("timeout", use=lambda helper: helper.open())["open"],
    "call": accepts(6, 99, lambda helper: helper.shell_call("Windows")), **{state: {
    "capture": ask(state, "capture"), "keys": ask(state, "keys", events=[[97, 1], [97, 0]]), "press": ask(state, "button", name="left", down=True),
    "read": ask(state, "read"), "wheel": ask(state, "wheel", direction="up"), "release": ask(state, "button", name="left", down=False),
} for state in ("unlocked", "locked", "extension gone")}}))
`;

test("helper: a picture received before the lock is refused after it, and so is every input but a release", { skip: !has("python3") && "needs python3" }, () => {
  const answers = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", LOCKED_RULE, HELPER], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  const once = { tickets: 1, alone: true, isTold: true, left: 0 };
  assert.deepEqual(answers.current, { open: true, ...once });
  assert.deepEqual(answers.version4, { open: false, ...once }, "version 4 does not hear what the person does in a window");
  assert.deepEqual(answers.version5, { open: false, ...once }, "version 5 does not see a choice to shut down");
  assert.equal(answers.unheardLock, false, "a lock that was not announced is a stop");
  assert.deepEqual(answers.older, { open: false, ...once }, "an extension that says the lock too late is refused at once");
  assert.deepEqual(answers.refuses, { open: false, ...once }, "a refusal is not tried again");
  assert.deepEqual(answers.late, { open: true, tickets: 3, alone: true, isTold: true, left: 0 }, "two missed tickets, each gone before the next");
  assert.equal(answers.never, null, "there, but never answers");
  assert.deepEqual(answers.busy, [{ open: null, ...once }, { open: null, ...once }], "a shell too busy to reply is not a missing extension");
  assert.equal(answers.busyOpen, "silent-extension");
  assert.equal(answers.call.tickets, 0, "a call in the middle of an action never asks for a new admission");
  const release = ["done", ["NotifyPointerButton"]];
  const reads = Object.fromEntries(["unlocked", "locked", "extension gone"].map((state) => [state, new Set(answers[state].read)]));
  assert.deepEqual(reads, { unlocked: new Set([true]), locked: new Set([false]), "extension gone": new Set([false]) }, "a text read before the lock");
  for (const state of Object.keys(reads)) {
    assert.equal(answers[state].read.length, 8, "every read answers");
    delete answers[state].read;
  }
  assert.deepEqual(answers.unlocked, {
    capture: ["picture", []], keys: ["done", ["NotifyKeyboardKeysym", "NotifyKeyboardKeysym"]], press: release, wheel: ["done", ["NotifyPointerAxisDiscrete"]], release,
  });
  const nothing = ["refused", []];
  for (const state of ["locked", "extension gone"]) assert.deepEqual(answers[state], { capture: nothing, keys: nothing, press: nothing, wheel: nothing, release }, state);
});

// What the application itself names as focused, for the report: [[role, number of children], ...].
const NAMED_FOCUS = `
import sys, importlib.util
spec = importlib.util.spec_from_file_location("reader", sys.argv[1])
reader = importlib.util.module_from_spec(spec); spec.loader.exec_module(reader)
item = reader.front(reader.frames())
print([[node.get_role_name(), node.get_child_count()] for node in reader.focused(item[1]) or []] if item else "no window")
`;
// Chrome says in one call what has the focus: a huge page must neither hide a password field nor stop the typing.
// What the keyring and GNOME's other password requests show: a dialog of the shell itself, over the window in front.
const SHELL_PROMPT = `
import gi
gi.require_version("Gcr", "4")
from gi.repository import Gcr
prompt = Gcr.SystemPrompt.open(20, None)
prompt.set_property("message", "Unlock the keyring")
prompt.password(None)
`;
const SHELL_FOCUS = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("reader", sys.argv[1])
reader = importlib.util.module_from_spec(spec); spec.loader.exec_module(reader)
print([(app.get_name(), frame.get_role_name(), frame.get_name(), reader.has(frame, reader.Atspi.StateType.ACTIVE), None if (known := reader.focused(frame)) is None else [node.get_role_name() for node in known]) for app, frame, _ in reader.frames()])
`;
test("a password that GNOME itself asks for, over a text field, is recognised", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const field = spawn("zenity", ["--entry", "--title=Your name"], { env, stdio: "ignore" });
  cleanups.push(() => field.kill());
  await until(async () => (await driver.windows()).some((item) => item.title === "Your name" && item.isActive), "the text field");
  assert.equal(await driver.isPasswordFocused(), false);
  assert.equal(await driver.isPasswordAsked(), false);
  const prompt = spawn("python3", ["-I", "-c", SHELL_PROMPT], { env, stdio: ["ignore", "ignore", "pipe"] });
  let complaint = "";
  prompt.stderr.on("data", (chunk) => { complaint += chunk; });
  cleanups.push(() => prompt.kill());
  await pause(2500);
  t.diagnostic(`prompt ${prompt.exitCode === null ? "waiting" : `ended ${prompt.exitCode}`} ${complaint.trim().slice(-300)}`);
  t.diagnostic(`windows ${JSON.stringify((await driver.windows()).map((item) => [item.title, item.app, item.isActive]))}`);
  t.diagnostic(`focus ${execFileSync("python3", ["-I", "-B", "-W", "ignore", "-c", SHELL_FOCUS, READER], { env, encoding: "utf8" }).trim()}`);
  if (process.env.NOYAU_PROMPT_PICTURE) fs.writeFileSync(process.env.NOYAU_PROMPT_PICTURE, (await encodeScreen(await driver.capture(), { maxWidthPx: 1280, format: "png" })).data);
  assert.equal(prompt.exitCode, null, "the request is on the screen");
  assert.equal(await driver.isPasswordFocused(), true);
  assert.equal(await driver.isPasswordAsked(), true);
  const session = new ScreenSession({ sessionId: "noyau-agent-prompt", driver, mode: "autonomous" });
  const refused = async () => {
    for (const attempt of [() => session.act("agent", { type: "click", x: 640, y: 400 }), () => session.act("agent", { type: "read" }), () => session.screenshot()]) await assert.rejects(attempt(), /itself asks for a password/);
    assert.ok((await session.frame(640)).data.length > 1000, "the person still watches");
  };
  await refused();
  // The person moves to a button of the request: it is still there.
  await driver.press("Tab");
  await until(async () => !(await driver.isPasswordFocused()), "the focus on a button", 5000);
  await refused();
  // The person shows what they type: GNOME then calls it a plain text field.
  await driver.press("Shift+Tab");
  await driver.move({ x: 780, y: 370 });
  await driver.button("left", true);
  await driver.button("left", false);
  await pause(500);
  assert.equal(await driver.isPasswordFocused(), false);
  await refused();
  prompt.kill();
  await until(async () => !(await driver.isPasswordFocused()), "the request to go away", 5000);
  await until(async () => !(await driver.isPasswordAsked()), "nothing asked any more", 5000);
  // GNOME's "Run a command" has a text field too, and is no password request.
  await driver.press("Alt+F2");
  await pause(1000);
  assert.equal(await driver.isPasswordAsked(), false);
  await driver.press("Escape");
  field.kill("SIGSTOP");
  cleanups.push(() => field.kill("SIGCONT"));
  const began = performance.now();
  assert.equal(await driver.isPasswordAsked(), false);
  assert.ok(performance.now() - began < 1000, "another application that hangs is not waited for");
});

test("Chrome: a password field is told from a text field on a huge page", { skip: skipReason("google-chrome"), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const page = path.join(path.dirname(tokenFile), "page.html");
  const rows = "<script>for (let i = 0; i < 9000; i += 1) document.body.append(Object.assign(document.createElement('p'), { textContent: 'line ' + i }));</script>";
  const inner = "<input type=password aria-label=Inner autofocus>";
  const pages = [["Text", "<input aria-label=Name autofocus>", false], ["Secret", "<input type=password aria-label=Secret autofocus>", true], ["Framed", `<iframe srcdoc="${inner}" onload="this.contentWindow.focus(); this.contentDocument.querySelector('input').focus()"></iframe>`, true]];
  for (const [title, field, isPassword] of pages) {
    fs.writeFileSync(page, `<!doctype html><title>${title}</title><body>${field}${rows}</body>`);
    const chrome = spawn("google-chrome", ["--ozone-platform=wayland", "--password-store=basic", "--no-first-run", "--no-default-browser-check", "--force-renderer-accessibility", `--user-data-dir=${path.dirname(tokenFile)}/chrome-${title}`, `file://${page}`], { env, stdio: "ignore", detached: true });
    const stop = () => { try { process.kill(-chrome.pid); } catch { /* already gone */ } };
    cleanups.push(stop);
    await until(async () => (await driver.windows()).find((item) => item.title.startsWith(title) && item.isActive), `Chrome with ${title}`);
    await pause(4000); // the accessibility tree of 9000 lines
    const beganMs = Date.now();
    const answer = await driver.isPasswordFocused().catch((error) => error.message);
    const tookMs = Date.now() - beganMs;
    t.diagnostic(`${title}: ${answer} in ${tookMs} ms, named ${execFileSync("python3", ["-I", "-B", "-W", "ignore", "-c", NAMED_FOCUS, READER], { env, encoding: "utf8" }).trim()}`);
    assert.equal(answer, isPassword, title);
    stop();
    await until(async () => !(await driver.windows()).some((item) => item.title.startsWith(title)), "Chrome to close");
  }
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

// A GNOME that no longer says when somebody is active.
const installDeafener = (dir) => installCutter(dir, "deafener@test", `
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
export default class extends Extension {
  enable() { global.backend.get_core_idle_monitor = () => { throw new Error("none"); }; }
  disable() { delete global.backend.get_core_idle_monitor; }
}`);

const gdbus = (env, dest, objectPath, method, ...args) => execFileSync("gdbus", ["call", "--session", "--dest", dest, "--object-path", objectPath, "--method", method, ...args], { env, encoding: "utf8" });
const cutter = (env, method) => gdbus(env, "org.gnome.Shell", "/test/Cutter", `test.Cutter.${method}`);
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

// Whatever is not proven to be a lock is the person's stop, and stays one after the unlock.
const STOPS = {
  "the button, then the lock screen in the same instant": (env) => cutter(env, "StopThenLock"),
  "the button, then the lock screen half a second later": async (env) => { cutter(env, "Stop"); await pause(400); showLock(env, true); },
  "a sharing that ends while the screen is unlocked": async (env, driver) => {
    cutter(env, "Cut");
    // Still unlocked, and GNOME's word goes through the portal: a picture of the same desktop may come out meanwhile.
    await until(() => driver.capture().then(() => false, () => true), "the end of the sharing", 1000);
  },
  "a lock with an extension that was reloaded meanwhile": async (env) => {
    for (const method of ["DisableExtension", "EnableExtension"]) gdbus(env, "org.gnome.Shell", "/org/gnome/Shell", `org.gnome.Shell.Extensions.${method}`, "noyau-screen@getnoyau");
    await pause(500);
    showLock(env, true);
  },
  "the extension turned off, even without a lock": (env) => gdbus(env, "org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions.DisableExtension", "noyau-screen@getnoyau"),
};
for (const [name, act] of Object.entries(STOPS)) {
  test(`a stop: ${name}`, { skip: skipReason(), timeout: 60_000 }, async (t) => {
    const { env, tokenFile, cleanups } = await startDesktop(t, { prepare: installCutter });
    const heard = [];
    const driver = linuxWaylandDriver({ env, tokenFile });
    await driver.open((kind) => heard.push(kind));
    cleanups.push(() => driver.close());
    await act(env, driver);
    await refuseAll(driver, /sharing was stopped/);
    await until(() => heard.includes("stop"), "the stop", 5000);
    showLock(env, false);
    await pause(1500);
    await refuseAll(driver, /sharing was stopped/);
  });
}

test("a lock, then the button: the agent goes on after the unlock, and the button stops it for good", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t, { prepare: installCutter });
  const heard = [];
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open((kind) => heard.push(kind));
  cleanups.push(() => driver.close());
  showLock(env, true);
  await until(() => driver.isLocked().catch(() => false), "the lock");
  cutter(env, "Stop"); // nothing is shared any more: GNOME's button has nothing to stop
  showLock(env, false);
  await until(() => driver.capture().then(({ data }) => data.length > 0, () => false), "the picture after the unlock");
  assert.equal(heard.includes("stop"), false);
  cutter(env, "Stop");
  await until(() => heard.includes("stop"), "the stop", 5000);
  await refuseAll(driver, /sharing was stopped/);
  showLock(env, true);
  await pause(1500);
  showLock(env, false);
  await pause(1500);
  await refuseAll(driver, /sharing was stopped/);
});

test("after a lock, a sharing request that GNOME shows again is told at once, and works once accepted", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups, approver } = await startDesktop(t, { prepare: installCutter });
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  approver.kill();
  showLock(env, true);
  await until(() => driver.isLocked().catch(() => false), "the lock");
  await assert.rejects(driver.capture(), /screen is locked/);
  fs.rmSync(tokenFile);
  showLock(env, false);
  await pause(3000); // the driver tries again every 2 s
  const beganMs = Date.now();
  await assert.rejects(driver.capture(), (error) => /asks the person again/.test(error.message) && error.isForAgent === true);
  assert.ok(Date.now() - beganMs < 15_000);
  const person = spawn("python3", ["-W", "ignore", APPROVE, "30"], { env, stdio: "ignore" });
  cleanups.push(() => person.kill());
  await until(() => driver.capture().then(({ data }) => data.length > 0, () => false), "the picture once the person accepted", 30_000);
});

test("after a lock, closing while GNOME asks again takes the request away: nothing is left to accept", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups, approver } = await startDesktop(t, { prepare: installCutter });
  const driver = linuxWaylandDriver({ env, tokenFile, reopenPatienceMs: 4000 });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  approver.kill();
  showLock(env, true);
  await until(() => driver.isLocked().catch(() => false), "the lock");
  fs.rmSync(tokenFile);
  showLock(env, false);
  await until(() => driver.capture().then(() => false, (error) => /asks the person again/.test(error.message)), "the request", 20_000);
  driver.close();
  const person = spawn("python3", ["-W", "ignore", APPROVE, "8"], { env, stdio: ["ignore", "pipe", "ignore"] });
  let said = "";
  person.stdout.on("data", (chunk) => { said += chunk; });
  await once(person, "exit");
  assert.equal(said, "", "there was no request to accept");
  assert.equal(fs.existsSync(tokenFile), false, "no permission was recorded");
  await assert.rejects(driver.capture(), /not open/);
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
const CYAN = [10, 200, 250];
const PINK = [200, 10, 200];
const DRAG_PAGE = `<!doctype html><title>Drag</title><style>div{position:absolute;width:140px;height:90px}
#box{left:60px;top:80px;background:rgb(${PURPLE})}#zone{left:600px;top:320px;width:260px;height:180px;background:rgb(${CYAN})}#slider{left:60px;top:250px;width:60px;height:40px;background:rgb(${PINK})}</style>
<div id=box draggable=true></div><div id=zone></div><div id=slider></div><script>
const say = (text) => { document.title += " " + text; };
box.ondragstart = (event) => event.dataTransfer.setData("text", "box");
zone.ondragover = (event) => event.preventDefault();
zone.ondrop = (event) => { event.preventDefault(); say("dropped " + event.dataTransfer.getData("text") + " " + event.isTrusted); };
let from = null;
slider.onpointerdown = (event) => { from = event.clientX; slider.setPointerCapture(event.pointerId); };
slider.onpointermove = (event) => { if (from !== null) slider.style.left = 60 + event.clientX - from + "px"; };
slider.onpointerup = (event) => { say("slid " + Math.round((event.clientX - from) / 10) * 10); from = null; };
</script>`;

const TAKEN = /taken the screen back/;
test("inside a window, full screen or over the shell, the person's input takes the screen back and the agent's own does not", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const sessionOf = async (mode, changes = {}) => {
    const driver = linuxWaylandDriver({ env, tokenFile });
    const own = []; // each session hears the input of the others
    const session = await new ScreenSession({ sessionId: `noyau-agent-${mode}`, driver: { ...driver, ...changes, open: (listen) => driver.open((kind) => { own.push(kind); listen(kind); }) }, mode }).start();
    session.planApproved = true;
    cleanups.push(() => session.close());
    return { driver, session, heard: own };
  };
  const { driver, session, heard } = await sessionOf("autonomous");
  const person = linuxWaylandDriver({ env, tokenFile });
  await person.open(() => {});
  cleanups.push(() => person.close());
  const giveBack = async () => { await pause(300); session.setController("agent"); session.noteLook(); session.graceUntilMs = 0; heard.length = 0; };
  const show = async (title, ...more) => {
    const app = spawn("python3", ["-I", "-W", "ignore", "-c", COLOUR_WINDOW, title, "white", ...more], { env, stdio: "ignore" });
    cleanups.push(() => app.kill());
    const window = await until(async () => (await driver.windows()).find((item) => item.title === title && item.isActive && item.width > 400), title);
    await pause(700); // its opening animation
    return { app, x: window.x + 300, y: window.y + 200 };
  };
  // Over some 300 ms, like a hand: the core wants six motions in 400 ms, and the shell groups those of one frame.
  const wiggle = async (at) => { for (let count = 0; count < 12; count += 1) { await person.move({ x: at.x + (count % 2) * 30, y: at.y + 60 }); await pause(18); } };
  const inputs = (at) => ({
    motion: () => wiggle(at),
    button: async () => { await person.button("left", true); await person.button("left", false); },
    wheel: () => person.wheel("down"),
    key: () => person.press("a"),
  });

  const takes = async (where, at) => {
    await person.move(at);
    for (const [name, input] of Object.entries(inputs(at))) {
      await giveBack();
      await input();
      await until(() => session.controller === "user", `${name} ${where}`, 3000).catch((error) => { throw new Error(`${error.message}, heard ${heard}`); });
      if (name === "motion") assert.deepEqual([...new Set(heard)], ["motion"], `${where}: a motion is no key, the core lets a small one pass`);
      await assert.rejects(session.act("agent", { type: "press", key: "a" }), TAKEN, `${name} ${where}: the next key`);
      await assert.rejects(session.act("agent", { type: "click", ...at }), TAKEN, `${name} ${where}: the next click`);
      assert.equal(session.controller, "user");
    }
  };

  const full = await show("Full", "full");
  await takes("full screen", full);
  full.app.kill();
  const window = await show("Plain");
  await takes("in a window", window);

  await giveBack();
  await session.act("agent", { type: "click", x: window.x, y: window.y });
  await session.act("agent", { type: "press", key: "Control+a" });
  await session.act("agent", { type: "type", text: "Agent 2026" });
  await session.act("agent", { type: "scroll", x: window.x, y: window.y, deltaY: 200 });
  await session.act("agent", { type: "drag", from: { x: window.x, y: window.y }, to: { x: window.x + 80, y: window.y + 80 } });
  await pause(500);
  assert.deepEqual(heard, [], "nothing the agent does is the person's");
  assert.equal(session.controller, "agent");

  // Both at the same moment: while the agent types, then in the middle of its drag.
  const typing = assert.rejects(session.act("agent", { type: "type", text: "n".repeat(400) }), TAKEN);
  await pause(80); // it is pasted in some 425 ms, and the hand needs six motions to be heard
  await wiggle(window);
  await typing;
  await giveBack();
  const dragging = assert.rejects(session.act("agent", { type: "drag", from: { x: window.x, y: window.y }, to: { x: window.x + 200, y: window.y } }), TAKEN);
  await until(async () => (await driver.pointer()).mask & 0x100, "the agent's button down", 2000);
  while (session.controller === "agent" && heard.length < 40) await wiggle(window);
  await dragging;
  assert.equal((await driver.pointer()).mask & 0x100, 0, "the button is up");

  // Typed key by key (a long text is normally pasted), the agent's keys hide the person's: it must pause to hear them.
  const { session: typist, heard: typistHeard } = await sessionOf("autonomous", { paste: null });
  typist.graceUntilMs = 0;
  await pause(300);
  typistHeard.length = 0;
  await typist.act("agent", { type: "type", text: "agent types ".repeat(10) });
  assert.deepEqual(typistHeard, [], "its own long typing never stops it");
  const stopped = typist.act("agent", { type: "type", text: "agent types ".repeat(40) }).then(() => "typed it all", (error) => error.message);
  await pause(1500);
  const heldMs = Date.now();
  let isDone = false;
  stopped.then(() => { isDone = true; });
  while (!isDone && Date.now() - heldMs < 5000) { await person.press("a"); await pause(30); } // a key that repeats
  assert.match(await stopped, /taken the screen back/);
  const tookMs = Date.now() - heldMs;
  assert.ok(tookMs < 1500, `stopped after ${tookMs} ms`);
  t.diagnostic(`a repeated key stopped the typing after ${tookMs} ms`);
  await typist.close();

  // The announcement of 3 s in Supervised mode: a key during it cancels the action.
  const supervised = (await sessionOf("supervised")).session;
  await pause(300);
  const announced = assert.rejects(supervised.act("agent", { type: "press", key: "b" }), TAKEN);
  await until(() => supervised.pendingStop, "the announcement", 3000);
  await person.press("a");
  await announced;
  assert.equal(supervised.controller, "user");
  await supervised.close();

  await takes("over the shell", { x: 400, y: 15 });
});

test("an extension that cannot listen to the person's input: open() refuses", { skip: skipReason(), timeout: 90_000 }, async (t) => {
  const { env, tokenFile } = await startDesktop(t, { prepare: installDeafener });
  await assert.rejects(linuxWaylandDriver({ env, tokenFile }).open(() => {}), (error) => error.statusCode === 503 && error.message === info.messages["wayland-extension"]);
  assert.equal(fs.existsSync(tokenFile), false, "before any sharing request");
});

test("drags through the core: a slider, a drop zone and a window's title bar", { skip: skipReason("google-chrome"), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  const session = await new ScreenSession({ sessionId: "noyau-agent-drag", driver, mode: "autonomous" }).start();
  cleanups.push(() => session.close());
  const drag = (from, x, y) => session.act("agent", { type: "drag", from, to: { x: from.x + x, y: from.y + y } });
  const front = async (title) => (await driver.windows()).find((item) => item.title.startsWith(title) && item.isActive);

  const page = path.join(path.dirname(tokenFile), "drag.html");
  fs.writeFileSync(page, DRAG_PAGE);
  const chrome = spawn("google-chrome", ["--ozone-platform=wayland", "--password-store=basic", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${path.dirname(tokenFile)}/chrome-drag`, `file://${page}`], { env, stdio: "ignore", detached: true });
  cleanups.push(() => { try { process.kill(-chrome.pid); } catch { /* already gone */ } });
  await until(() => front("Drag"), "the page");
  // While the window opens it grows on the screen: the small slider is not found yet, and the places still move.
  let earlier = "";
  const [box, zone, slider] = await until(async () => {
    const places = [await placeOf(driver, PURPLE), await placeOf(driver, CYAN), await placeOf(driver, PINK)];
    const isStill = places.every(Boolean) && JSON.stringify(places) === earlier;
    earlier = JSON.stringify(places);
    return isStill && places;
  }, "the box, the zone and the slider");
  await drag(slider, 300, 0);
  await until(() => front("Drag slid 300"), "the slider 300 px further", 3000);
  await drag(box, zone.x - box.x, zone.y - box.y);
  await until(() => front("Drag slid 300 dropped box true"), "the drop", 3000).catch(async (error) => { throw new Error(`${error.message}, title ${JSON.stringify((await driver.windows()).map((item) => item.title))}`); });

  const app = spawn("python3", ["-I", "-W", "ignore", "-c", COLOUR_WINDOW, "Movable", "white"], { env, stdio: "ignore" });
  cleanups.push(() => app.kill());
  await until(() => front("Movable"), "the window");
  await pause(700); // its opening animation
  const before = await front("Movable");
  await drag({ x: before.x + 80, y: before.y + 20 }, -200, 60);
  await until(async () => { const { x, y } = await front("Movable"); return x === before.x - 200 && y === before.y + 60; }, "the window to follow", 3000);
});

// argv: title, application name, width, height, "menu" for a button whose menu is taller than the window.
const MENU_WINDOW = `
import sys, gi
gi.require_version("Gtk", "4.0")
from gi.repository import Gdk, GLib, Gtk
title, app, width, height, kind = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
GLib.set_prgname(app); Gtk.init()
css = Gtk.CssProvider(); css.load_from_data(b".opener { background: rgb(${PURPLE}); } .item { background: rgb(${CYAN}); min-width: 200px; min-height: 60px; } .gap { min-height: 180px; }")
Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, 900)
window = Gtk.Window(title=title, default_width=width, default_height=height)
def button(name, action):
    made = Gtk.Button(has_frame=False); made.add_css_class(name); made.connect("clicked", lambda *_: action()); return made
if kind == "menu":
    menu = Gtk.Popover(); box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL); gap = Gtk.Box(); gap.add_css_class("gap"); box.append(gap)
    box.append(button("item", lambda: window.set_title(title + " chosen"))); menu.set_child(box)
    opener = button("opener", menu.popup); menu.set_parent(opener); window.set_child(opener)
window.present(); GLib.MainLoop().run()
`;

test("a menu that extends over another window: usable over an ordinary one, refused when a terminal is involved", { skip: skipReason(), timeout: 120_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const open = async (title, app, width, height, kind) => {
    const child = spawn("python3", ["-I", "-W", "ignore", "-c", MENU_WINDOW, title, app, width, height, kind], { env, stdio: "ignore" });
    cleanups.push(() => child.kill());
    await until(async () => (await driver.windows()).find((item) => item.title === title && item.isActive), title);
    return child;
  };
  // [application below, application of the menu, is the click on the menu accepted]. The person opens the windows and the menu.
  for (const [below, owner, isAccepted] of [["plain-below", "plain-menu", true], ["kgx", "plain-menu", false], ["plain-below", "kgx", false]]) {
    const name = `${owner} over ${below}`;
    const children = [await open("Below", below, 1000, 700, "plain"), await open("Owner", owner, 220, 120, "menu")];
    await pause(700);
    await driver.move(await until(() => placeOf(driver, PURPLE), "the button"));
    await driver.button("left", true);
    await driver.button("left", false);
    const item = await until(() => placeOf(driver, CYAN), `the menu of ${name}`);
    const window = (await driver.windows()).find((each) => each.title === "Owner");
    assert.ok(item.y > window.y + window.height, "the item is outside its own window");
    // A session of its own: windows that appear during one count as opened by its agent, who may use them.
    const session = new ScreenSession({ sessionId: "noyau-agent-menu", driver, mode: "autonomous" });
    const click = session.act("agent", { type: "click", ...item });
    if (isAccepted) await click; else await assert.rejects(click, { statusCode: 403 }, name);
    await pause(400);
    assert.equal((await driver.windows()).some((each) => each.title === "Owner chosen"), isAccepted, name);
    for (const child of children) child.kill();
    await until(async () => (await driver.windows()).length === 0, "the windows to close");
  }
});

const GTK3_WINDOW = `
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk
window = Gtk.Window(title="Menus"); window.set_default_size(420, 300)
def menu(*names):
    made = Gtk.Menu()
    for name in names:
        item = Gtk.MenuItem(label=name); item.connect("activate", lambda _item, name=name: window.set_title("Menus " + name)); made.append(item)
    made.show_all(); return made
bar = Gtk.MenuBar(); file = Gtk.MenuItem(label="File"); file.set_submenu(menu("New", "Open")); bar.append(file)
opener = Gtk.MenuButton(label="More"); bubble = Gtk.Popover(); inside = Gtk.Button(label="Inside"); inside.show(); bubble.add(inside); opener.set_popover(bubble)
area = Gtk.EventBox(); area.add(Gtk.Label(label="Area")); context = menu("Cut", "Copy")
area.connect("button-press-event", lambda _area, event: (context.popup_at_pointer(event), True)[1] if event.button == 3 else False)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
box.pack_start(bar, False, False, 0); box.pack_start(opener, False, False, 0); box.pack_start(area, True, True, 0)
window.add(box); window.show_all(); Gtk.main()
`;

test("an open menu or bubble gives no place, so nothing is clicked by name there; closed, and in a web page, places are right", { skip: skipReason("google-chrome"), timeout: 110_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const click = async ({ x, y }, button = "left") => { await driver.move({ x, y }); await driver.button(button, true); await driver.button(button, false); await pause(600); };
  const named = (page, label) => page.controls?.find((control) => control.label === label);
  // A window moves while it opens, and so does the page of Chrome: three equal places in a row.
  const steady = async (label) => {
    const places = [];
    return until(async () => {
      places.push(named(await driver.readPage(), label));
      const last = places.slice(-3);
      return last.length === 3 && last.every((place) => place && place.x === last[0].x && place.y === last[0].y) && last[0];
    }, `${label} to stop moving`);
  };
  const opened = (what) => until(async () => { const page = await driver.readPage(); return page.isPartial && page; }, what, 5000);
  const windowOf = async (title) => (await driver.windows()).find((window) => window.title.startsWith(title) && window.isActive);
  const app = spawn("python3", ["-I", "-W", "ignore", "-c", GTK3_WINDOW], { env, stdio: "ignore" });
  cleanups.push(() => app.kill());
  await until(() => windowOf("Menus"), "the GTK 3 window");
  const closed = await until(async () => { const page = await driver.readPage(); return named(page, "File") && named(page, "More") && page; }, "its controls");
  assert.deepEqual([closed.isPartial, closed.note], [undefined, undefined]);
  await click(await steady("File"));
  const open = await opened("the File menu");
  assert.deepEqual([Boolean(named(open, "File")), named(open, "New"), open.unplaced], [true, undefined, ["New", "Open"]]);
  assert.match(open.text, /\[menuitem\] New/);
  const session = new ScreenSession({ sessionId: "noyau-agent-menu", driver, mode: "autonomous" });
  await assert.rejects(session.clickNamed("New"), /menu or a bubble is open.*Nothing was clicked/);
  // From the picture, as the note says: the first entry is under the one that opened it.
  await driver.press("ArrowDown");
  await driver.press("Enter");
  await until(() => windowOf("Menus New"), "the entry chosen with the keyboard");
  const again = await driver.readPage();
  assert.deepEqual([again.isPartial, again.note], [undefined, undefined], "nothing is left of a closed menu");
  await click(named(again, "More"));
  const bubble = await driver.readPage();
  assert.deepEqual([named(bubble, "Inside"), Boolean(named(bubble, "File")), bubble.isPartial], [undefined, true, undefined]);
  assert.match(bubble.text, /\[button\] Inside/);
  assert.deepEqual(bubble.unplaced, ["Inside"]);
  await driver.press("Escape");
  await pause(400);
  const window = await windowOf("Menus");
  await click({ x: window.x + 150, y: window.y + 240 }, "right");
  const context = await opened("the right-click menu");
  assert.deepEqual([named(context, "Copy"), context.unplaced], [undefined, ["Cut", "Copy"]]);
  assert.match(context.text, /\[menuitem\] Copy/);
  app.kill();
  await until(async () => (await driver.windows()).length === 0, "the window to close");

  const file = path.join(path.dirname(tokenFile), "menu.html");
  fs.writeFileSync(file, "<!doctype html><title>Web</title><body><div role=menu><div role=menuitem tabindex=0 onclick=\"document.title = 'Web clicked'\">Reply</div></div></body>");
  const chrome = spawn("google-chrome", ["--ozone-platform=wayland", "--password-store=basic", "--no-first-run", "--no-default-browser-check", "--force-renderer-accessibility", "--lang=en", `--user-data-dir=${path.dirname(tokenFile)}/chrome-menu`, `file://${file}`], { env, stdio: "ignore", detached: true });
  cleanups.push(() => { try { process.kill(-chrome.pid); } catch { /* already gone */ } });
  const web = await until(async () => { const page = await driver.readPage(); return named(page, "Reply") && page; }, "the menu of the page");
  assert.equal(web.isPartial, undefined);
  await click(await steady("Reply"));
  await until(() => windowOf("Web clicked"), "the click on the web menu");
  await click(await steady("Chrome"));
  const own = await opened("Chrome's own menu");
  assert.deepEqual(own.controls.filter((control) => /^New window/.test(control.label)), []);
  assert.match(own.text, /\[menuitem\] New window/);
});

test("Chrome's list of earlier entries does not take a click by name on what it hides: the typed text stays", { skip: skipReason("google-chrome"), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const site = http.createServer((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Shop</title><body style="font:18px sans-serif;margin:40px"><form><input name="shop" aria-label="Shop name" style="display:block;width:280px;padding:8px;margin-bottom:14px"><label><input type="checkbox" name="terms" value="yes" style="width:280px"> I accept the terms</label><p><button style="margin-top:80px">Continue</button></form>
<script>const sent = new URLSearchParams(location.search); if (sent.has("shop")) document.title = "Sent [" + sent.get("shop") + "] " + sent.get("terms");</script>`)).listen(0, "127.0.0.1");
  cleanups.push(() => { site.closeAllConnections(); site.close(); });
  await once(site, "listening");
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const chrome = spawn("google-chrome", ["--ozone-platform=wayland", "--password-store=basic", "--no-first-run", "--no-default-browser-check", "--force-renderer-accessibility", "--lang=en", `--user-data-dir=${path.dirname(tokenFile)}/chrome-entries`, `http://127.0.0.1:${site.address().port}/`], { env, stdio: "ignore", detached: true });
  cleanups.push(() => { try { process.kill(-chrome.pid); } catch { /* already gone */ } });
  const session = new ScreenSession({ sessionId: "noyau-agent-entries", driver, mode: "autonomous" });
  const sent = (title) => until(async () => (await driver.windows()).some((window) => window.title.startsWith(title)), title, 8000);
  await until(async () => (await driver.readPage()).controls?.some((control) => control.label === "Shop name"), "the form");
  await pause(1500);
  await session.clickNamed("Shop name");
  await driver.type("Noyau Shop Paris", async () => {});
  await session.clickNamed("Continue");
  await sent("Sent [Noyau Shop Paris] null");
  await pause(1000);
  await session.clickNamed("Shop name");
  await driver.type("Noyau", async () => {});
  await until(async () => (await driver.readPage()).hasOpenList, "Chrome's list of earlier entries", 5000);
  await session.clickNamed("I accept the terms");
  await session.clickNamed("Continue");
  await sent("Sent [Noyau] yes");
});

test("Chrome without a password store waits for GNOME's own request: it is recognised, and the page opens once it is answered", { skip: skipReason("google-chrome", "gnome-keyring-daemon"), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const site = http.createServer((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end("<title>Shop</title><button>Open the shop</button>")).listen(0, "127.0.0.1");
  cleanups.push(() => { site.closeAllConnections(); site.close(); });
  await once(site, "listening");
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const chrome = spawn("google-chrome", ["--ozone-platform=wayland", "--no-first-run", "--no-default-browser-check", "--force-renderer-accessibility", "--lang=en", `--user-data-dir=${path.dirname(tokenFile)}/chrome-store`, `http://127.0.0.1:${site.address().port}/`], { env, stdio: "ignore", detached: true });
  cleanups.push(() => { try { process.kill(-chrome.pid); } catch { /* already gone */ } });
  await until(() => driver.isPasswordAsked(), "GNOME's request", 20_000);
  const isShown = async () => (await driver.windows()).some((window) => window.title.startsWith("Shop"));
  assert.equal(await isShown(), false, "the page waits");
  const began = performance.now();
  for (let index = 0; index < 5; index += 1) await driver.isPasswordAsked();
  t.diagnostic(`isPasswordAsked: ${Math.round((performance.now() - began) / 5)} ms`);
  // The person turns it down: Chrome then goes on without the store.
  await driver.press("Escape");
  await until(isShown, "the page", 10_000);
  assert.equal(await driver.isPasswordAsked(), false);
});

test("GNOME Settings is known by its program name and says which panel it shows", { skip: skipReason("gnome-control-center"), timeout: 90_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  const settings = spawn("gnome-control-center", ["privacy"], { env, stdio: "ignore" });
  cleanups.push(() => settings.kill());
  const window = await until(async () => (await driver.windows()).find((item) => item.appId === "org.gnome.Settings"), "GNOME Settings");
  assert.equal(window.app, "gnome-control-center");
  await until(async () => await driver.settingsPanel(window) === "privacy", "the privacy panel", 5000);
  // The running Settings shows another panel.
  execFileSync("gnome-control-center", ["sound"], { env, stdio: "ignore", timeout: 10_000 });
  await until(async () => await driver.settingsPanel(window) === "sound", "the sound panel", 5000);
  assert.equal(await driver.settingsPanel({ app: "google-chrome", title: "Settings" }), undefined);
});

// Another program of the session: it leaves a ticket the way it is told to, then calls Open and Windows on one connection.
const INTRUDER = `
import os, sys, time
import gi
from gi.repository import Gio, GLib
name, mode, written, said, knocks = sys.argv[1] or str(os.getpid()), int(sys.argv[2], 8), sys.argv[3], sys.argv[4], int(sys.argv[5])
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
bus_id = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetId", None, None, 0, 1500, None).unpack()[0]
path = os.path.join(os.environ["XDG_RUNTIME_DIR"], "noyau-screen-" + bus_id, name)
if written:
    os.umask(0)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    os.write(fd, written.encode()); os.close(fd)
for _ in range(knocks):
    bus.emit_signal("org.gnome.Shell", "/org/noyau/ScreenControl", "org.noyau.ScreenControl", "Knock", None)
time.sleep(0.5)
for method, args in (("Open", GLib.Variant("(s)", (said,))), ("Windows", None)):
    try:
        bus.call_sync("org.gnome.Shell", "/org/noyau/ScreenControl", "org.noyau.ScreenControl", method, args, None, 0, 3000, None)
        print(method, "ok")
    except GLib.Error as error:
        print(method, Gio.DBusError.get_remote_error(error).split(".")[-1])
`;

test("the shell extension answers Noyau's screen control only, and only while it is on", { skip: skipReason(), timeout: 150_000 }, async (t) => {
  const { env, tokenFile, cleanups } = await startDesktop(t);
  const call = (method, ...args) => {
    try {
      return execFileSync("gdbus", ["call", "--session", "--dest", "org.gnome.Shell", "--object-path", "/org/noyau/ScreenControl", "--method", `org.noyau.ScreenControl.${method}`, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) { return error.stderr; }
  };
  const intrude = ({ name = "", mode = "600", written = "", said = "", knocks = 1 } = {}) => execFileSync("python3", ["-I", "-W", "ignore", "-c", INTRUDER, name, mode, written, said, String(knocks)], { env, encoding: "utf8" }).trim().split("\n");
  const METHODS = [["Windows"], ["Focus", "1"], ["Pointer"], ["Warp", "10", "10"], ["IsLocked"], ["Open", "guess"]];
  const secret = "a".repeat(64);

  for (const [method, ...args] of METHODS) assert.match(call(method, ...args), /UnknownMethod|UnknownObject/, `${method} does not exist while screen control is off`);
  const nothing = ["Open UnknownMethod", "Windows UnknownMethod"];
  assert.deepEqual(intrude({ said: secret, knocks: 3000 }), nothing, "a knock without a ticket, even a flood of them");
  // What a driver from before the knock does: this extension does not answer it.
  assert.deepEqual(intrude({ written: secret, said: secret, knocks: 0 }), nothing, "a ticket without a knock");

  const driver = linuxWaylandDriver({ env, tokenFile });
  await driver.open(() => {});
  cleanups.push(() => driver.close());
  for (const [method, ...args] of METHODS) assert.match(call(method, ...args), /AccessDenied/, `${method} is refused to another program`);

  const refused = ["Open AccessDenied", "Windows AccessDenied"];
  assert.deepEqual(intrude({ said: secret }), refused, "no ticket");
  assert.deepEqual(intrude({ written: secret, said: "b".repeat(64) }), refused, "wrong secret");
  assert.deepEqual(intrude({ name: "1", written: secret, said: secret }), refused, "the ticket of another process");
  assert.deepEqual(intrude({ mode: "644", written: secret, said: secret }), refused, "a ticket others can read");
  assert.deepEqual(intrude({ written: "short", said: "short" }), refused, "a guessable secret");
  // The control: the same steps done right are admitted, so the refusals above come from the checks.
  assert.deepEqual(intrude({ written: secret, said: secret }), ["Open ok", "Windows ok"]);

  // The person's input goes to the driver alone.
  let overheard = "";
  const spy = spawn("gdbus", ["monitor", "--session", "--dest", "org.gnome.Shell", "--object-path", "/org/noyau/ScreenControl"], { env, stdio: ["ignore", "pipe", "ignore"] });
  cleanups.push(() => spy.kill());
  spy.stdout.on("data", (chunk) => { overheard += chunk; });
  await until(() => overheard.includes("org.gnome.Shell"), "the listener");
  const heard = [];
  const person = linuxWaylandDriver({ env, tokenFile });
  const listener = linuxWaylandDriver({ env, tokenFile });
  await listener.open((kind) => heard.push(kind));
  cleanups.push(() => listener.close());
  await person.open(() => {});
  cleanups.push(() => person.close());
  await person.move({ x: 300, y: 300 });
  await until(() => heard.includes("motion"), "the person's motion at the driver");
  await pause(300);
  assert.doesNotMatch(overheard, /Input/);

  driver.close();
  listener.close();
  person.close();
  await until(() => /UnknownMethod|UnknownObject/.test(call("Windows")), "the extension to withdraw once screen control is off");

  // An extension that cannot start leaves nothing behind that the driver would take for one that is on.
  const extensions = (method) => gdbus(env, "org.gnome.Shell", "/org/gnome/Shell", `org.gnome.Shell.Extensions.${method}`, "noyau-screen@getnoyau");
  const runtime = env.XDG_RUNTIME_DIR;
  const folder = path.join(runtime, fs.readdirSync(runtime).find((name) => name.startsWith("noyau-screen-")));
  extensions("DisableExtension");
  await until(() => !fs.existsSync(folder), "the folder to go");
  fs.writeFileSync(folder, "in the way");
  extensions("EnableExtension");
  await until(() => /'state': <3/.test(extensions("GetExtensionInfo")), "the extension's failure");
  await assert.rejects(linuxWaylandDriver({ env, tokenFile }).open(() => {}), /missing, turned off or too old/);
});
