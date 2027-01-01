// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appPaths, restart, turnOff, turnOn, withApp } from "./install.js";
import { leaveWithApp, startedByApp } from "./app-parent.js";
import { infoPlist } from "./bundle.js";
import { readProgram, serviceState } from "../platform/service-upgrade.js";
import { render } from "../platform/service-launchd.js";

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const launcher = fs.readFileSync(file("./launcher.swift"), "utf8");
const hasSwift = process.platform === "darwin" && spawnSync("xcrun", ["-f", "swiftc"]).status === 0;
const temporary = (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-app-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};
const service = (home) => render({ nodePath: "/opt/node/bin/node", appDir: "/opt/noyau", home });

test("the application goes in front of Node, and everything else of the service file stays", (t) => {
  const home = temporary(t);
  const paths = appPaths({ home });
  const plist = service(home);
  const next = withApp(plist, paths);
  assert.equal(next.replace(/\s*<string>\/bin\/sh<\/string>|\s*<string>[^<]*\/app\/(start\.sh|Noyau\.app)<\/string>/g, ""), plist);
  assert.ok(next.includes(`<array><string>/bin/sh</string><string>${paths.script}</string><string>${paths.app}</string><string>/opt/node/bin/node</string>`));
  assert.equal(withApp(next, paths), next, "once");
  assert.equal(readProgram(next).node, "/opt/node/bin/node", "Noyau still reads which Node it runs");
  assert.throws(() => withApp(plist.replace("/opt/node/bin/node", "/bin/bash"), paths), /does not start Node/);
});

test("turning it on keeps the old service file, turning it off leaves it and sets a flag", async (t) => {
  const home = temporary(t);
  const unit = path.join(home, "service.plist");
  fs.writeFileSync(unit, service(home));
  const run = async () => ({ stdout: "" });
  assert.equal((await turnOn({ home, run, file: unit })).changed, true);
  const paths = appPaths({ home });
  assert.equal(fs.readFileSync(paths.backup, "utf8"), service(home));
  assert.ok(fs.existsSync(paths.script));
  await turnOff({ home });
  assert.ok(fs.existsSync(paths.off));
  assert.equal((await turnOn({ home, run, file: unit })).changed, false);
  assert.equal(fs.existsSync(paths.off), false);
});

test("an application macOS does not accept is not installed", async (t) => {
  const home = temporary(t);
  const unit = path.join(home, "service.plist");
  fs.writeFileSync(unit, service(home));
  const run = async (command) => { if (command.endsWith("codesign")) throw new Error("not signed"); return { stdout: "" }; };
  await assert.rejects(turnOn({ home, run, file: unit }), /not signed/);
  assert.equal(fs.readFileSync(unit, "utf8"), service(home));
});

test("a service file that does not lint is not put in place", async (t) => {
  const home = temporary(t);
  const unit = path.join(home, "service.plist");
  fs.writeFileSync(unit, service(home));
  const run = async (command) => { if (command.endsWith("plutil")) throw new Error("bad plist"); return { stdout: "" }; };
  await assert.rejects(turnOn({ home, run, file: unit }), /bad plist/);
  assert.equal(fs.readFileSync(unit, "utf8"), service(home));
  assert.deepEqual(fs.readdirSync(home).filter((name) => name.endsWith("noyau-new")), []);
});

test("when launchd refuses the new file, the one from before goes back and is loaded", async (t) => {
  const home = temporary(t);
  const unit = path.join(home, "service.plist");
  fs.writeFileSync(unit, service(home));
  await turnOn({ home, run: async () => ({ stdout: "" }), file: unit });
  const loaded = [];
  const run = async (_command, args) => {
    if (args[0] !== "bootstrap") return { stdout: "" };
    const content = fs.readFileSync(unit, "utf8");
    if (content.includes("start.sh")) throw new Error("5: Input/output error");
    loaded.push(content);
    return { stdout: "" };
  };
  await assert.rejects(restart({ home, file: unit, isFileChanged: true, run, wait: async () => {} }), /from before is back/);
  assert.deepEqual(loaded, [service(home)]);
});

test("start.sh starts Node directly when the application is off, missing or refused", { skip: process.platform === "win32" && "a shell script" }, (t) => {
  const folder = temporary(t);
  const app = path.join(folder, "Noyau.app");
  fs.mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true });
  const verify = path.join(folder, "codesign");
  const script = path.join(folder, "start.sh");
  fs.writeFileSync(script, fs.readFileSync(file("./start.sh"), "utf8").replace("/usr/bin/codesign", verify));
  const application = (check) => fs.writeFileSync(path.join(app, "Contents/MacOS/Noyau"), `#!/bin/sh\n[ "$1" = --check ] && exit ${check}\necho "through the application: $*"\n`, { mode: 0o755 });
  const start = (isSigned) => {
    fs.writeFileSync(verify, `#!/bin/sh\nexit ${isSigned ? 0 : 1}\n`, { mode: 0o755 });
    return spawnSync("sh", [script, app, "/bin/echo", "directly"], { encoding: "utf8" }).stdout.trim();
  };
  assert.equal(start(true), "directly", "missing");
  application(0);
  assert.equal(start(true), "through the application: /bin/echo directly");
  assert.equal(start(false), "directly", "a signature that is not Noyau's");
  application(137);
  assert.equal(start(true), "directly", "macOS kills it at start");
  application(0);
  fs.writeFileSync(path.join(folder, "off"), "");
  assert.equal(start(true), "directly", "turned off");
});

test("the launcher refuses anyone but launchd's job, has one build and no option", () => {
  assert.match(launcher, /^let serviceLabel = "dev\.noyau\.server"$/m);
  assert.doesNotMatch(launcher, /^\s*#(?:if|elseif|else)\b|getenv|environment\[/m);
  assert.match(launcher, /^if !isServiceJob\(\) \{/m);
  assert.match(infoPlist(), /<key>LSUIElement<\/key><true\/>/);
});

test("the launcher passes on signals, the exit code and the environment", { skip: !hasSwift && "needs a Mac with swiftc", timeout: 120_000 }, async (t) => {
  const folder = temporary(t);
  const build = (name, source) => {
    fs.writeFileSync(path.join(folder, `${name}.swift`), source);
    const built = spawnSync("swiftc", ["-swift-version", "5", "-o", path.join(folder, name), path.join(folder, `${name}.swift`)], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    return path.join(folder, name);
  };
  const shipped = build("shipped", launcher);
  assert.equal(spawnSync(shipped, ["--check"]).status, 0);
  const refused = spawnSync(shipped, ["/bin/echo", "x"], { encoding: "utf8" });
  assert.equal(refused.status, 64);
  assert.equal(refused.stdout, "");
  // The same source with the question to launchd answered yes: a test cannot be the Noyau service.
  const open = build("open", launcher.replace("if !isServiceJob() {", "if false {"));
  const node = (code) => [process.execPath, "-e", code];
  const ran = spawnSync(open, node("process.stdout.write(`${process.env.NOYAU_APP_PID === String(process.ppid)} ${process.env.KEPT}`); process.exit(7)"), { encoding: "utf8", env: { ...process.env, KEPT: "kept" } });
  assert.equal(ran.stdout, "true kept");
  assert.equal(ran.status, 7);
  const child = spawn(open, node("process.on('SIGTERM', () => process.exit(3)); console.log('up'); setTimeout(() => {}, 30000)"), { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  await new Promise((resolve) => { child.stdout.once("data", resolve); });
  child.kill("SIGTERM");
  assert.deepEqual(await new Promise((resolve) => { child.once("exit", (code, signal) => resolve([code, signal])); }), [3, null]);
  const killed = spawnSync(open, node("process.kill(process.pid, 'SIGKILL')"));
  assert.equal(killed.signal, "SIGKILL");
});

test("a server started by the application is still the service, and leaves when the application dies", async () => {
  assert.equal(startedByApp({ env: { NOYAU_APP_PID: "40" }, ppid: 40 }), 40);
  assert.equal(startedByApp({ env: { NOYAU_APP_PID: "40" }, ppid: 41 }), 0, "an agent inherits the variable, not the parent");
  const run = async () => ({ stdout: "\tpid = 40\n" });
  const state = (app) => serviceState({ run, pid: 77, app, execArgv: ["--disable-sigusr1"] });
  assert.equal((await state(40)).reason, "");
  assert.equal((await state(0)).reason, "not-service");
  let parent = 40;
  await new Promise((resolve) => {
    const timer = leaveWithApp({ env: { NOYAU_APP_PID: "40" }, parent: () => parent, stop: resolve, everyMs: 5 });
    timer.ref();
    parent = 1;
  });
  assert.equal(leaveWithApp({ env: {}, parent: () => 40 }), null);
});
