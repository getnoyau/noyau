// SPDX-License-Identifier: AGPL-3.0-only
// The real driver on a private virtual display: never the screen of whoever runs the tests. Skipped without Xvfb.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { linuxX11Driver } from "./drivers/linux-x11.js";
import { ScreenSession } from "./session.js";
import { ScreenControl } from "./manager.js";
import { ComputerBrowser } from "../computer-tab.js";

const has = (binary) => { try { execFileSync("which", [binary], { stdio: "ignore" }); return true; } catch { return false; } };
const isMissing = process.platform !== "linux" || !["Xvfb", "zenity", "dbus-run-session"].every(has);
const READY_TIMEOUT_MS = 10_000;

async function until(check, what) {
  for (const deadline = Date.now() + READY_TIMEOUT_MS; Date.now() < deadline;) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  throw new Error(`Timed out: ${what}`);
}

test("on a virtual screen, the agent finds a native dialog, types in it and confirms it", { skip: isMissing && "needs Xvfb and zenity", timeout: 90_000 }, async (t) => {
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const [line] = await once(server.stdio[3], "data");
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", GDK_BACKEND: "x11" };
  delete env.WAYLAND_DISPLAY;
  const driver = linuxX11Driver({ env });
  const session = await new ScreenSession({ sessionId: "noyau-agent-own", driver, mode: "autonomous" }).start();
  let dialog = null;
  t.after(async () => {
    await session.close();
    // The whole group: a dialog or bus left behind keeps the output open, and the test run never ends.
    try { process.kill(-dialog.pid, "SIGKILL"); } catch { /* not started, or already gone */ }
    dialog?.stdout.destroy();
    server.kill();
    await once(server, "exit");
  });
  dialog = spawn("dbus-run-session", ["--", "zenity", "--entry", "--title=Your name"], { env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
  // Listening from the start: the dialog can close while the typing call is still returning.
  let isClosed = false;
  dialog.on("close", () => { isClosed = true; });
  let answer = "";
  dialog.stdout.on("data", (chunk) => { answer += chunk; });
  const window = await until(async () => (await session.act("agent", { type: "windows" })).windows.find((item) => item.title === "Your name"), "dialog");
  await session.act("agent", { type: "focus", id: window.id });
  assert.ok((await session.screenshot()).data.length > 1000);
  assert.equal(await driver.powerChoice(), false, "no GNOME here to offer a shutdown");
  await session.act("agent", { type: "wait", ms: 500 });
  await session.act("agent", { type: "type", text: "Zoé 2026\n" });
  await until(() => isClosed, "the dialog closes once the text is confirmed");
  // The accessibility daemon started on the same bus may print a line of its own first.
  assert.equal(answer.trim().split("\n").at(-1), "Zoé 2026");
  assert.ok(session.steps.find((step) => step.action === "type").shot);
});

const isGtk4Zenity = () => { try { return Number.parseInt(execFileSync("zenity", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), 10) >= 4; } catch { return false; } };

test("a GTK 4 window lists its controls without the wrong places it reports", { skip: (isMissing || !isGtk4Zenity()) && "needs Xvfb and zenity 4", timeout: 60_000 }, async (t) => {
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  t.after(async () => { server.kill(); await once(server, "exit"); });
  const [line] = await once(server.stdio[3], "data");
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", GDK_BACKEND: "x11", READER: fileURLToPath(new URL("./drivers/page-reader.py", import.meta.url)) };
  delete env.WAYLAND_DISPLAY;
  // The reader and the dialog share one private bus; the reader is asked again until the dialog is in the tree.
  const script = `/usr/libexec/at-spi-bus-launcher --launch-immediately >/dev/null 2>&1 & sleep 1
zenity --entry --title=Places --text=Name >/dev/null 2>&1 & dialog=$!
for _ in $(seq 1 30); do page=$(python3 -I -W ignore "$READER" read Places); case "$page" in *'"title": "Places"'*OK*) break;; esac; sleep 0.5; done
echo "PAGE $page"; echo "VALUE $(python3 -I -W ignore "$READER" value 17 17 "{\\"pid\\":$dialog,\\"title\\":\\"Places\\"}")"; kill $dialog`;
  const { stdout } = await new Promise((resolve, reject) => {
    const child = spawn("dbus-run-session", ["--", "bash", "-c", script], { env, stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", () => resolve({ stdout: output }));
  });
  const page = JSON.parse(stdout.match(/^PAGE (.*)$/m)[1]);
  assert.deepEqual(page.controls, []);
  assert.equal(page.withoutPlaces, true);
  assert.match(page.note, /screenshot/);
  assert.match(page.text, /\[button\] OK/);
  assert.equal(JSON.parse(stdout.match(/^VALUE (.*)$/m)[1]).value, "", "no value is read at a place GTK 4 made up");
});

test("typing is refused when the reader fails, not on a desktop without the accessibility service", { skip: isMissing && "needs Xvfb", timeout: 60_000 }, async (t) => {
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const [line] = await once(server.stdio[3], "data");
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-reader-"));
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", PATH: `${bin}:${process.env.PATH}`, DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" };
  delete env.WAYLAND_DISPLAY;
  delete env.AT_SPI_BUS_ADDRESS;
  const driver = linuxX11Driver({ env });
  t.after(async () => { driver.close(); server.kill(); await once(server, "exit"); await fs.rm(bin, { recursive: true, force: true }); });
  assert.equal(await driver.isPasswordFocused(), false);
  await fs.writeFile(path.join(bin, "python3"), "#!/bin/sh\necho 'TimeoutError: no answer' >&2\nexit 1\n", { mode: 0o755 });
  await assert.rejects(driver.isPasswordFocused(), /no answer/);
  assert.equal(await driver.fieldValue(), null);
  assert.equal((await driver.readPage()).note, "The accessibility service did not answer: use screenshots.");
});

// The services that a bus starts leave its group: they are known by the runtime folder they were given.
async function killAllIn(dir) {
  for (let round = 0; round < 3; round += 1) {
    for (const pid of (await fs.readdir("/proc")).filter((name) => /^\d+$/.test(name))) {
      const given = await fs.readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
      if (given.split("\0").includes(`XDG_RUNTIME_DIR=${path.join(dir, "run")}`)) try { process.kill(Number(pid), "SIGKILL"); } catch { /* already gone */ }
    }
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
}

// A store with a dummy password, in folders of its own: the keyring of whoever runs the tests is never touched.
test("Chrome waits for a locked password store: the person is asked once, types the password, and the page opens", { skip: (isMissing || !["google-chrome", "gnome-keyring-daemon"].every(has) || !existsSync("/usr/libexec/gcr-prompter")) && "needs Xvfb, Chrome and gnome-keyring with its prompter", timeout: 90_000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-store-"));
  for (const name of ["run", "data"]) await fs.mkdir(path.join(dir, name), { mode: 0o700 });
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const [line] = await once(server.stdio[3], "data");
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", GDK_BACKEND: "x11", XDG_SESSION_TYPE: "x11", XDG_CURRENT_DESKTOP: "GNOME", XDG_RUNTIME_DIR: path.join(dir, "run"), XDG_DATA_HOME: path.join(dir, "data") };
  for (const name of ["WAYLAND_DISPLAY", "AT_SPI_BUS_ADDRESS", "GNOME_KEYRING_CONTROL"]) delete env[name];
  const groups = [];
  const bus = async (script) => {
    const child = spawn("dbus-run-session", ["--", "bash", "-c", script], { env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    groups.push(child);
    const [out] = await once(child.stdout, "data");
    return { child, out: String(out).trim() };
  };
  const site = http.createServer((_request, response) => response.writeHead(200, { "content-type": "text/html" }).end("<title>Shop</title><button>Open the shop</button>")).listen(0, "127.0.0.1");
  let control = null;
  t.after(async () => {
    await control?.closeAll();
    site.closeAllConnections();
    site.close();
    for (const child of groups) child.stdout?.destroy();
    await killAllIn(dir);
    server.kill();
    await once(server, "exit");
    // Chrome wakes the desktop's file services, which mount folders there: never delete through a mount.
    for (const mount of ["gvfs", "doc"]) try { execFileSync("fusermount3", ["-uz", path.join(dir, "run", mount)], { stdio: "ignore" }); } catch { /* not mounted */ }
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const maker = await bus("(printf dummy; sleep 3) | gnome-keyring-daemon --unlock --components=secrets > /dev/null & until [ -f \"$XDG_DATA_HOME/keyrings/login.keyring\" ]; do sleep 0.1; done; sleep 0.5; echo made; sleep 60");
  maker.child.stdout.destroy();
  await killAllIn(dir);
  await fs.rm(path.join(dir, "run", "keyring"), { recursive: true, force: true });
  env.DBUS_SESSION_BUS_ADDRESS = (await bus("echo $DBUS_SESSION_BUS_ADDRESS; exec sleep 80")).out;
  const asked = [];
  control = new ScreenControl({
    dataDir: dir, presenceCheckMs: 0, isEnabled: () => true, getMode: () => "autonomous", isMasterOn: () => true, canRequest: () => true,
    openPage: async (_id, url) => { groups.push(spawn("google-chrome", ["--force-renderer-accessibility", "--no-first-run", "--no-default-browser-check", "--disable-gpu", `--user-data-dir=${dir}/chrome`, url], { env, detached: true, stdio: "ignore" })); return new URL(url).origin; },
    pick: () => ({ driver: linuxX11Driver({ env }), reason: null }),
  });
  const browser = new ComputerBrowser({ screenControl: control, notifyAsk: async (_id, ask) => { asked.push(ask); } });
  await browser.route({ sessionId: "noyau-agent-store", profileId: "owner", body: { url: `http://127.0.0.1:${site.address().port}/` } });
  const tab = browser.get("noyau-agent-store");
  const page = tab.act("agent", { type: "wait-text", text: "Open the shop", timeoutMs: 30_000 });
  page.catch(() => {});
  await until(() => tab.ask, "the person to be asked");
  assert.match(tab.ask.reason, /computer asks for a password, and the agent cannot go on/);
  const session = await tab.session();
  await assert.rejects(session.act("agent", { type: "type", text: "dummy" }), /taken|screen back/i);
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  await session.act("user", { type: "type", text: "dummy\n" });
  assert.equal((await page).found, true);
  assert.deepEqual([asked.length, tab.ask, tab.controller], [1, null, "agent"]);
  await tab.act("agent", { type: "click", selector: "Open the shop" });
});

const hasGtk = () => { try { execFileSync("python3", ["-I", "-c", "import gi; gi.require_version('Gtk', '3.0'); from gi.repository import Gtk"], { stdio: "ignore" }); return true; } catch { return false; } };

// A window over the whole screen that reports each press it gets: what the banner covers must still be clickable.
const UNDER = `import gi
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gtk
window = Gtk.Window(type=Gtk.WindowType.POPUP)
window.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
window.connect("button-press-event", lambda _w, event: print("pressed", int(event.y_root), flush=True))
window.resize(1024, 768)
window.show_all()
print("ready", flush=True)
Gtk.main()
`;

test("the banner shows at the top of the screen, lets clicks through and goes away", { skip: (process.platform !== "linux" || !has("Xvfb") || !has("xwininfo") || !hasGtk()) && "needs Xvfb, xwininfo and GTK", timeout: 60_000 }, async (t) => {
  const server = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1024x768x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
  const [line] = await once(server.stdio[3], "data");
  const env = { ...process.env, DISPLAY: `:${String(line).trim()}`, XAUTHORITY: "/dev/null", GDK_BACKEND: "x11", LC_ALL: "C.UTF-8", NO_AT_BRIDGE: "1" };
  delete env.WAYLAND_DISPLAY;
  const driver = linuxX11Driver({ env });
  let under = null;
  t.after(async () => { driver.close(); under?.kill(); server.kill(); await once(server, "exit"); });
  await driver.open(() => {});
  under = spawn("python3", ["-I", "-c", UNDER], { env, stdio: ["ignore", "pipe", "ignore"] });
  let output = "";
  under.stdout.on("data", (chunk) => { output += chunk; });
  await until(() => output.includes("ready"), "the window under the banner");
  const tree = () => execFileSync("xwininfo", ["-root", "-tree"], { env, encoding: "utf8" });
  driver.banner({ name: "Ada" });
  const place = await until(() => tree().match(/"Noyau screen control".*?(\d+)x(\d+)\+\d+\+\d+ {2}\+(\d+)\+(\d+)/), "the banner");
  const [width, height, x, y] = place.slice(1).map(Number);
  assert.equal(y, 0);
  assert.ok(Math.abs(x + width / 2 - 512) <= 2 && width > 200 && height < 60, place[0]);
  assert.ok(!(await driver.windows()).some((window) => window.title === "Noyau screen control"));
  await driver.move({ x: 512, y: Math.floor(height / 2) });
  await driver.button("left", true);
  await driver.button("left", false);
  await until(() => output.includes("pressed"), "the click reaches what is under the banner");
  if (process.env.BANNER_CAPTURE) {
    const shot = await driver.capture();
    await fs.writeFile(process.env.BANNER_CAPTURE, shot.data);
  }
  driver.banner(null);
  await until(() => !tree().includes("Noyau screen control"), "the banner is taken down");
});
