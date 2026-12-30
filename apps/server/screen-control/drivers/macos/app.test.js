// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { agentPlist, appPaths, connectHelper, helperHash, infoPlist, install, installedBuild, isInstalled, openPane, remove, requestPermissions, reveal, sourceHash, status } from "./app.js";

const temporaryHome = () => fs.mkdtemp(path.join(os.tmpdir(), "nsh-"));
function recorder() {
  const calls = [];
  return { calls, run: async (command, args) => { calls.push([path.basename(command), ...args]); return { stdout: "" }; } };
}
const fakeBuild = (hash) => async (folder, { id }) => {
  await fs.mkdir(path.join(folder, "Contents/MacOS"), { recursive: true });
  await fs.writeFile(path.join(folder, "Contents/MacOS/NoyauScreenHelper"), "binary");
  await fs.writeFile(path.join(folder, "Contents/Info.plist"), infoPlist(id, hash));
};

test("install puts the app and its launchd agent in place, and keeps an app built from the same source", async () => {
  const home = await temporaryHome();
  const { calls, run } = recorder();
  assert.equal(isInstalled({ home }), false);
  assert.deepEqual(await install({ home, run, build: fakeBuild(sourceHash()) }), { isRebuilt: true });
  const paths = appPaths({ home });
  assert.equal(isInstalled({ home }), true);
  assert.equal(installedBuild({ home }), sourceHash());
  assert.equal((await fs.stat(paths.directory)).mode & 0o777, 0o700);
  const plist = await fs.readFile(paths.plist, "utf8");
  assert.equal(plist, agentPlist(paths));
  assert.doesNotMatch(plist, /RunAtLoad|KeepAlive|EnvironmentVariables/);
  assert.ok(calls.some(([command, verb]) => command === "launchctl" && verb === "bootstrap"));
  // Building again would lose the grants of an ad hoc app.
  assert.deepEqual(await install({ home, run, build: () => assert.fail("must not build") }), { isRebuilt: false });
  assert.deepEqual((await fs.readdir(path.join(home, "Applications"))), ["Noyau Screen Helper.app"]);
});

const LINE = "// SPDX-License-Identifier: AGPL-3.0-only\n";
const plain = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 12);
const helperSource = () => fsSync.readFileSync(new URL("./helper.swift", import.meta.url), "utf8");

test("the licence line of the public export does not change what the helper is named, any other change does", () => {
  const source = "// A helper.\nimport AppKit\n";
  // The public file's plain hash: what the builds already released carry.
  assert.equal(helperHash(source), plain(LINE + source));
  assert.equal(helperHash(LINE + source), plain(LINE + source));
  const others = [`${source} `, source.replace("AppKit", "Appkit"), `\n${LINE}${source}`, `// A helper.\n${LINE}import AppKit\n`, LINE + LINE + source,
    LINE.replace("AGPL-3.0-only", "MIT") + source, LINE.replace("\n", " \n") + source, LINE.replace("\n", "\r\n") + source, ` ${LINE}${source}`];
  assert.equal(new Set([source, ...others].map(helperHash)).size, others.length + 1);
});

test("this checkout names its helper as the public export of it would, and builds it under that name", async () => {
  const source = helperSource();
  const unlicensed = source.startsWith(LINE) ? source.slice(LINE.length) : source;
  assert.equal(sourceHash(), plain(LINE + unlicensed));
  // The export itself, where this tree has it (the public one does not).
  const script = new URL("../../../../../scripts/publish-public.mjs", import.meta.url);
  if (fsSync.existsSync(script)) assert.equal(plain((await import(script.href)).withSpdx("apps/server/screen-control/drivers/macos/helper.swift", unlicensed)), sourceHash());
  const home = await temporaryHome();
  await install({ home, run: recorder().run });
  assert.equal(installedBuild({ home }), plain(LINE + unlicensed));
});

test("an app from an older source is replaced; a failed build leaves the installed one", async () => {
  const home = await temporaryHome();
  const { run } = recorder();
  await install({ home, run, build: fakeBuild("older") });
  await assert.rejects(install({ home, run, build: async () => { throw new Error("helper.swift:1: error: broken"); } }), /did not build: helper\.swift:1: error/);
  assert.equal(installedBuild({ home }), "older");
  await assert.rejects(install({ home, run, build: async () => { throw new Error("xcrun: error: invalid active developer path"); } }), /xcode-select --install/);
  assert.deepEqual(await install({ home, run, build: fakeBuild(sourceHash()) }), { isRebuilt: true });
  assert.equal(installedBuild({ home }), sourceHash());
});

test("remove unloads, takes back the grants of this app only and deletes what install made", async () => {
  const home = await temporaryHome();
  const { calls, run } = recorder();
  await install({ home, run, build: fakeBuild(sourceHash()) });
  calls.length = 0;
  assert.deepEqual(await remove({ home, run }), { removed: true });
  const paths = appPaths({ home });
  for (const target of [paths.app, paths.plist, paths.directory]) await assert.rejects(fs.stat(target), { code: "ENOENT" });
  assert.deepEqual(calls.filter(([command]) => command === "tccutil"), ["ScreenCapture", "Accessibility", "ListenEvent"].map((grant) => ["tccutil", "reset", grant, "app.noyau.screen-helper"]));
  calls.length = 0;
  assert.deepEqual(await remove({ home, run }), { removed: false });
  assert.equal(calls.some(([command]) => command === "tccutil"), false);
});

// Speaks like the app over its socket.
async function fakeApp(socketPath, { refused = false, permissions = { accessibility: true, screen: true, input: false }, asked = [] } = {}) {
  await fs.mkdir(path.dirname(socketPath), { recursive: true });
  const server = net.createServer((socket) => {
    if (refused) return socket.end(`${JSON.stringify({ event: "refused", reason: "Only the Noyau service is served." })}\n`);
    socket.write(`${JSON.stringify({ event: "ready", ...permissions })}\n`);
    socket.on("data", (data) => {
      for (const line of data.toString().split("\n").filter(Boolean)) {
        const request = JSON.parse(line);
        asked.push(request.cmd);
        socket.write(`${JSON.stringify({ id: request.id, ok: true, result: request.cmd === "permissions" ? permissions : true })}\n`);
      }
    });
    return null;
  });
  await new Promise((resolve) => server.listen(socketPath, resolve));
  return server;
}

test("a helper that is not running is started by launchd, then spoken to over its socket", async () => {
  // Socket paths are limited to 104 bytes: a short home.
  const home = await fs.mkdtemp("/tmp/nsh-");
  const { socket } = appPaths({ home });
  let server = null;
  const calls = [];
  const run = async (command, args) => { calls.push(args[0]); server = await fakeApp(socket); };
  const { client, hello } = await connectHelper({ home, run });
  assert.equal(hello.screen, true);
  assert.deepEqual(calls, ["kickstart"]);
  client.close();
  server.close();
});

test("status says what is missing, what an update lost, and when the server is not served", async () => {
  const home = await fs.mkdtemp("/tmp/nsh-");
  const { run } = recorder();
  assert.equal((await status({ home, run })).installed, false);
  await install({ home, run, build: fakeBuild("older") });
  const paths = appPaths({ home });
  let server = await fakeApp(paths.socket);
  const granted = await status({ home, run });
  assert.deepEqual([granted.installed, granted.outdated, granted.lostAfterUpdate, granted.permissions.screen], [true, true, false, true]);
  server.close();
  await install({ home, run, build: fakeBuild(sourceHash()) });
  const asked = [];
  server = await fakeApp(paths.socket, { permissions: { accessibility: false, screen: false, input: false }, asked });
  const lost = await status({ home, run });
  assert.deepEqual([lost.outdated, lost.lostAfterUpdate, lost.permissions.accessibility], [false, true, false]);
  assert.equal(asked.includes("requestPermissions"), false);
  await requestPermissions({ home, run });
  assert.ok(asked.includes("requestPermissions"));
  server.close();
  server = await fakeApp(paths.socket, { refused: true });
  assert.equal((await status({ home, run })).problem, "refused");
  server.close();
});

test("each permission opens its own pane without relying on a dialog, and Finder shows the app", async () => {
  const home = await fs.mkdtemp("/tmp/nsh-");
  const opened = [];
  const run = async (command, args) => { opened.push([command, ...args].join(" ")); };
  const connect = async () => { throw new Error("no helper"); };
  for (const [grant, pane] of [["accessibility", "Privacy_Accessibility"], ["screen", "Privacy_ScreenCapture"], ["input", "Privacy_ListenEvent"]]) {
    await openPane({ grant, home, run, connect });
    assert.equal(opened.at(-1), `/usr/bin/open x-apple.systempreferences:com.apple.preference.security?${pane}`);
  }
  await assert.rejects(openPane({ grant: "toString", home, run, connect }), { statusCode: 400 });
  await reveal({ home, run });
  assert.equal(opened.at(-1), `/usr/bin/open -R ${appPaths({ home }).app}`);
});

test("status starts the app again before believing that a permission is missing, and only then", async () => {
  const home = await fs.mkdtemp("/tmp/nsh-");
  await install({ home, run: recorder().run, build: fakeBuild(sourceHash()) });
  const restarts = [];
  const run = async (command, args) => { if (args[1] === "-k") restarts.push(args); };
  let server = await fakeApp(appPaths({ home }).socket, { permissions: { accessibility: true, screen: false, input: true } });
  await status({ home, run });
  await status({ home, run });
  server.close();
  assert.equal(restarts.length, 1, "asked again at once, the app is not started again");
  server = await fakeApp(appPaths({ home }).socket, { permissions: { accessibility: true, screen: true, input: false } });
  await status({ home, run });
  server.close();
  assert.equal(restarts.length, 1);
});

test("an entry still refused by a restarted helper is cleared before it is asked again; a granted one is left alone", async () => {
  const home = "/nonexistent-home";
  for (const [isGranted, expected] of [[false, ["kickstart", "reset Accessibility", "open"]], [true, ["kickstart"]]]) {
    const calls = [];
    const run = async (command, args) => { calls.push(command.endsWith("tccutil") ? `reset ${args[1]}` : command.endsWith("open") ? "open" : args[0]); return { stdout: "" }; };
    const connect = async () => ({ client: { request: async () => ({ result: { accessibility: isGranted } }), close() {} } });
    const result = await openPane({ grant: "accessibility", home, run, connect });
    assert.equal(result.granted, isGranted);
    assert.deepEqual(calls, expected);
  }
});
