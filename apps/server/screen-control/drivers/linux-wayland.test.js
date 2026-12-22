// SPDX-License-Identifier: AGPL-3.0-only
// Unit checks need nothing. The real-GNOME tests run with NOYAU_REAL_GNOME=1 only, on a throwaway headless desktop
// (scripts/computer-bench/linux-wayland/headless-session.sh): never the screen of whoever runs the tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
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
GLib.MainLoop().run()
`;

// A headless GNOME of its own, its sharing request accepted; stopped and removed with the test.
async function startDesktop(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-wayland-"));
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
  const approver = spawn("python3", ["-W", "ignore", APPROVE, "60"], { env, stdio: "ignore" });
  cleanups.push(() => approver.kill());
  return { env, tokenFile, cleanups };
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
let isCut = false;
const out = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, op, events } = JSON.parse(line);
  if (op === "close") { if (!isCut) out({ event: "input", kind: "stop" }); setTimeout(() => process.exit(0), 250); return; }
  if (op === "open" && process.env.FAKE.endsWith("-extension")) { out({ id, ok: false, error: process.env.FAKE }); return; }
  if (["windows", "locked", "password"].includes(op)) { out({ id, ok: false, error: "no answer" }); return; }
  if (op === "pointer") { setTimeout(() => out({ id, ok: true, x: 1, y: 2, mask: 0 }), 500); return; }
  if (op === "capture") { isCut = true; process.stdout.write(JSON.stringify({ id, ok: true, widthPx: 1, heightPx: 1, bytes: 4 }) + "\\nab"); setTimeout(() => process.stdout.write("cd"), 600); return; }
  if (op === "keys") require("node:fs").appendFileSync(process.env.KEYS_FILE, JSON.stringify(events) + "\\n");
  out({ id, ok: true, widthPx: 10, heightPx: 10 });
});`;

function fakeDriver(t, fake = "") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-wayland-fake-"));
  const keysFile = path.join(dir, "keys");
  fs.writeFileSync(keysFile, "");
  const driver = linuxWaylandDriver({ env: { ...process.env, FAKE: fake, KEYS_FILE: keysFile }, command: process.execPath, args: ["-e", FAKE_HELPER] });
  t.after(() => { driver.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { driver, keys: () => fs.readFileSync(keysFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
}

test("helper: a check that found nothing out is an error, never a reassuring answer", async (t) => {
  const { driver } = fakeDriver(t);
  await driver.open(() => {});
  for (const check of ["windows", "isLocked", "isPasswordFocused"]) await assert.rejects(driver[check](), /no answer/, check);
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
  heard.length = 0;
  let typed = 0;
  let stoppedAt = 0;
  const typing = driver.type("n".repeat(3000), async () => { typed += 1; if (heard.includes("stop")) { stoppedAt = typed; throw new Error("stopped"); } });
  const outcome = typing.then(() => "typed it all", (error) => error.message);
  await until(() => typed > 40, "the agent to type");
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
    await driver.focusWindow(id);
    await until(async () => (await driver.windows()).find((item) => item.id === id)?.isActive, `${title} in front`);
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
  await driver.focusWindow(first);
  await until(async () => (await driver.windows()).find((item) => item.id === first).isActive, "First in front again");
  await driver.press("Meta+k"); // First goes to the next workspace, and the screen with it
  await until(async () => (await driver.windows()).find((item) => item.title === "Second").isMinimized, "Second to be out of sight", 5000);
  assert.equal((await driver.windows()).find((item) => item.id === first).isMinimized, false);
});

test("a password field is recognised, and without the extension nothing is answered", { skip: skipReason(), timeout: 90_000 }, async (t) => {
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
  await assert.rejects(driver.isPasswordFocused());
  assert.equal(await driver.isLocked(), false, "GNOME's own lock service answers");
  const second = linuxWaylandDriver({ env, tokenFile: `${tokenFile}.none` });
  cleanups.push(() => second.close());
  const beganMs = Date.now();
  await assert.rejects(second.open(() => {}), /install-extension\.sh/);
  assert.ok(Date.now() - beganMs < 5000, "refused before the sharing request");
  assert.equal(fs.existsSync(`${tokenFile}.none`), false);
  execFileSync("gsettings", ["set", "org.gnome.shell", "disable-user-extensions", "false"], { env });
  await until(() => driver.windows().then((list) => list.length > 0, () => false), "the driver to work again", 5000);
});

// password() of reader.py on stand-in trees, with a stand-in for the accessibility library: no desktop and no python3-gi needed.
const PASSWORD_RULE = `
import importlib.util, json, sys, types
class Names(type):
    def __getattr__(cls, name): return name
Atspi = types.SimpleNamespace(init=lambda: None, Role=Names("Role", (), {}), StateType=Names("StateType", (), {}))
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
module.send = lambda *_: None

def ask(state, op, **request):
    sent, asked = [], []
    helper = module.Helper.__new__(module.Helper)
    helper.has_ended, helper.ended_by_lock = False, False
    helper.end_lock, helper.why_ended, helper.frame_lock = threading.Lock(), threading.Event(), threading.Lock()
    helper.last_own, helper.held_keys, helper.held_buttons = {}, set(), set()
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
    try:
        done = helper.capture(None)[2] if op == "capture" else module.handle(helper, {"op": op, **request})
        return ["picture" if op == "capture" else "done", sent]
    except Exception as error:
        return ["refused", sent]

# version None: the extension reacts to no ticket; reacts_to: the first ticket it notices; use: what the driver does with it.
def accepts(version, reacts_to=1, use=lambda helper: helper._open_shell(module.SHELL_OPEN_S)):
    secrets_seen, tickets = [], []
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
        helper.bus = types.SimpleNamespace(call_sync=bus_call)
        helper._shell_send = shell
        try:
            result = use(helper)
        except Exception as error:
            result = str(error)
        return {"open": result, "tickets": len(secrets_seen), "alone": all(tickets), "left": len(os.listdir(folder))}

print(json.dumps({"current": accepts(5), "older": accepts(3), "refuses": accepts("refuses"), "late": accepts(5, 3), "never": accepts(None)["open"],
    "busy": [accepts(reply) for reply in ("timeout", "org.freedesktop.DBus.Error.NoReply")], "busyOpen": accepts("timeout", use=lambda helper: helper.open())["open"],
    "call": accepts(5, 99, lambda helper: helper.shell_call("Windows")), **{state: {
    "capture": ask(state, "capture"), "keys": ask(state, "keys", events=[[97, 1], [97, 0]]), "press": ask(state, "button", name="left", down=True),
    "wheel": ask(state, "wheel", direction="up"), "release": ask(state, "button", name="left", down=False),
} for state in ("unlocked", "locked", "extension gone")}}))
`;

test("helper: a picture received before the lock is refused after it, and so is every input but a release", { skip: !has("python3") && "needs python3" }, () => {
  const answers = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", LOCKED_RULE, HELPER], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  const once = { tickets: 1, alone: true, left: 0 };
  assert.deepEqual(answers.current, { open: true, ...once });
  assert.deepEqual(answers.older, { open: false, ...once }, "an extension that says the lock too late is refused at once");
  assert.deepEqual(answers.refuses, { open: false, ...once }, "a refusal is not tried again");
  assert.deepEqual(answers.late, { open: true, tickets: 3, alone: true, left: 0 }, "two missed tickets, each gone before the next");
  assert.equal(answers.never, null, "there, but never answers");
  assert.deepEqual(answers.busy, [{ open: null, ...once }, { open: null, ...once }], "a shell too busy to reply is not a missing extension");
  assert.equal(answers.busyOpen, "silent-extension");
  assert.equal(answers.call.tickets, 1, "a call in the middle of an action has no patience");
  const release = ["done", ["NotifyPointerButton"]];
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
name, mode, written, said = sys.argv[1] or str(os.getpid()), int(sys.argv[2], 8), sys.argv[3], sys.argv[4]
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
bus_id = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetId", None, None, 0, 1500, None).unpack()[0]
path = os.path.join(os.environ["XDG_RUNTIME_DIR"], "noyau-screen-" + bus_id, name)
if written:
    os.umask(0)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    os.write(fd, written.encode()); os.close(fd)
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
  const intrude = ({ name = "", mode = "600", written = "", said = "" } = {}) => execFileSync("python3", ["-I", "-W", "ignore", "-c", INTRUDER, name, mode, written, said], { env, encoding: "utf8" }).trim().split("\n");
  const METHODS = [["Windows"], ["Focus", "1"], ["Pointer"], ["Warp", "10", "10"], ["IsLocked"], ["Open", "guess"]];
  const secret = "a".repeat(64);

  for (const [method, ...args] of METHODS) assert.match(call(method, ...args), /UnknownMethod|UnknownObject/, `${method} does not exist while screen control is off`);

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
});
