// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runDoctor, formatDoctor, nodeSupported } from "../apps/server/cli-doctor.js";
import { update, uninstall, defaultPrefix } from "../apps/server/cli-maintenance.js";
import { terminalQr } from "../apps/server/terminal-qr.js";
import { parseArgs } from "../apps/server/bin/noyau.mjs";

const created = [];
const tmp = async () => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-install-")); created.push(dir); return dir; };
after(() => Promise.all(created.map((dir) => fs.rm(dir, { recursive: true, force: true }))));
const service = (overrides = {}) => ({
  kind: "systemd",
  status: async () => ({ kind: "systemd", installed: false, active: false, state: "absent" }),
  uninstall: async () => ({ removed: true, file: "noyau.service" }),
  restartCommand: () => ["systemctl", ["--user", "restart", "noyau"]],
  ...overrides,
});
const linux = (svc = service()) => ({ name: "linux", service: svc, isWsl: () => false });

function doctorOptions(dataDir, overrides = {}) {
  return {
    dataDir,
    home: dataDir,
    env: { PATH: "/usr/bin" },
    node: "22.13.0",
    implementation: linux(),
    find: async (name) => `/usr/bin/${name}`,
    system: { packageManager: "apt" },
    probe: async () => "http://localhost:4242",
    agents: async () => [{ id: "claude", label: "Claude Code", installed: true, signedIn: true, version: "2.0" }],
    freeBytes: async () => 50 * 1024 ** 3,
    ...overrides,
  };
}

test("doctor: all ready when everything is present", async () => {
  const dir = await tmp();
  await fs.mkdir(path.join(dir, "tls"));
  await fs.writeFile(path.join(dir, "tls", "server-cert.pem"), "");
  const checks = await runDoctor(doctorOptions(dir));
  assert.deepEqual(checks.filter((check) => check.level === "error"), []);
  assert.ok(checks.some((check) => check.id === "engine:claude" && check.level === "ok"));
});

test("doctor : Node 22.13 minimum (pdfjs-dist)", () => {
  for (const version of ["22.13.0", "v22.14.1", "23.0.0", "24.1.0"]) assert.equal(nodeSupported(version), true, version);
  for (const version of ["20.19.0", "22.12.0", "v22.1.0", "18.19.0"]) assert.equal(nodeSupported(version), false, version);
});

test("doctor: each problem comes with its fix", async () => {
  const dir = await tmp();
  const checks = await runDoctor(doctorOptions(dir, {
    node: "18.19.0",
    find: async (name) => (name === "tmux" ? null : `/usr/bin/${name}`),
    probe: async () => null,
    agents: async () => [{ id: "codex", label: "Codex", installed: false, install: "npm install -g @openai/codex", login: "codex login" }],
    freeBytes: async () => 200 * 1024 ** 2,
  }));
  const byId = Object.fromEntries(checks.map((check) => [check.id, check]));
  assert.equal(byId.node.level, "error");
  assert.equal(byId.tmux.level, "error");
  assert.equal(byId.tmux.fix, "sudo apt install -y tmux");
  assert.equal(byId.disk.level, "warn");
  assert.equal(byId.https.level, "warn");
  assert.equal(byId.server.level, "warn");
  assert.match(byId.engines.fix, /npm install -g @openai\/codex.*codex login/);
  for (const check of checks.filter((item) => item.level !== "ok")) assert.ok(check.fix, `missing fix for ${check.id}`);
  const text = formatDoctor(checks);
  assert.match(text, /✗ tmux missing/);
  assert.match(text, /→ sudo apt install -y tmux/);
  assert.match(text, /3 problems to fix, 4 warnings\./);
});

test("doctor: service installed but silent", async () => {
  const dir = await tmp();
  const svc = service({ status: async () => ({ kind: "systemd", installed: true, active: false, state: "failed" }) });
  const checks = await runDoctor(doctorOptions(dir, { implementation: linux(svc), probe: async () => null, run: async () => ({ stdout: "yes\n" }) }));
  const server = checks.find((check) => check.id === "server");
  assert.equal(server.level, "error");
  assert.match(server.fix, /journalctl --user -u noyau/);
});

test("update --main: pull, dependencies, build then restart of the installed service", async () => {
  const app = await tmp();
  await fs.mkdir(path.join(app, ".git"));
  await fs.writeFile(path.join(app, "package.json"), JSON.stringify({ version: "1.0.0" }));
  const calls = [];
  const svc = service({ status: async () => ({ installed: true }) });
  const result = await update({ appDir: app, implementation: linux(svc), main: true, run: async (command, args) => calls.push([command, ...args].join(" ")), log: () => {} });
  assert.deepEqual(calls.map((call) => call.split(" ").slice(0, 4).join(" ")), [`git -C ${app} pull`, `env NOYAU_SKIP_PREPARE=1 npm --prefix`, `npm --prefix ${app} run`, "systemctl --user restart noyau"]);
  assert.equal(result.restarted, true);
});

test("update: refuses a folder that is not a git repo", async () => {
  const app = await tmp();
  await assert.rejects(update({ appDir: app, implementation: linux(), run: async () => {}, log: () => {}, env: {} }), /not a git repository/);
  await assert.rejects(update({ appDir: app, implementation: linux(), main: true, run: async () => {}, log: () => {} }), /not a git repository/);
});

test("uninstall: removes the install, keeps data without --purge", async () => {
  const home = await tmp();
  const prefix = defaultPrefix(home, {});
  const app = path.join(prefix, "app");
  await fs.mkdir(path.join(app, "bin"), { recursive: true });
  await fs.mkdir(path.join(prefix, "data"), { recursive: true });
  await fs.writeFile(path.join(app, "bin", "noyau.mjs"), "");
  await fs.mkdir(path.join(home, ".local", "bin"), { recursive: true });
  await fs.symlink(path.join(app, "bin", "noyau.mjs"), path.join(home, ".local", "bin", "noyau"));
  await uninstall({ appDir: app, implementation: linux(), home, env: {}, log: () => {} });
  assert.equal(await fs.access(app).then(() => true, () => false), false);
  assert.equal(await fs.lstat(path.join(home, ".local", "bin", "noyau")).then(() => true, () => false), false);
  assert.equal(await fs.access(path.join(prefix, "data")).then(() => true, () => false), true);
  await uninstall({ appDir: app, implementation: linux(), home, env: {}, purge: true, log: () => {} });
  assert.equal(await fs.access(prefix).then(() => true, () => false), false);
});

test("uninstall: removes the installer's sh launcher, never a foreign script", async () => {
  const home = await tmp();
  const app = path.join(defaultPrefix(home, {}), "app");
  await fs.mkdir(path.join(app, "bin"), { recursive: true });
  await fs.mkdir(path.join(home, ".local", "bin"), { recursive: true });
  const launcher = path.join(home, ".local", "bin", "noyau");
  await fs.writeFile(launcher, `#!/bin/sh\n# noyau: lanceur de l'installeur\nNODE="/opt/node/bin/node"; [ -x "$NODE" ] || NODE=node\nexec "$NODE" "${app}/bin/noyau.mjs" "$@"\n`);
  await fs.writeFile(path.join(home, ".zshrc"), 'alias ll="ls -l"\n\nexport PATH="$HOME/.local/bin:$PATH" # noyau: PATH\nexport EDITOR=vim\n');
  const result = await uninstall({ appDir: app, implementation: linux(), home, env: {}, log: () => {} });
  assert.ok(result.removed.includes(launcher));
  assert.equal(await fs.readFile(path.join(home, ".zshrc"), "utf8"), 'alias ll="ls -l"\n\nexport EDITOR=vim\n');
  await fs.mkdir(path.join(app, "bin"), { recursive: true });
  await fs.writeFile(launcher, "#!/bin/sh\nexec /usr/local/bin/autre-noyau \"$@\"\n");
  await uninstall({ appDir: app, implementation: linux(), home, env: {}, log: () => {} });
  assert.equal(await fs.access(launcher).then(() => true, () => false), true);
});

test("uninstall: recognizes the launcher marker written by the current install.sh", async () => {
  const home = await tmp();
  const app = path.join(defaultPrefix(home, {}), "app");
  await fs.mkdir(path.join(app, "bin"), { recursive: true });
  await fs.mkdir(path.join(home, ".local", "bin"), { recursive: true });
  const installer = await fs.readFile(new URL("../scripts/install.sh", import.meta.url), "utf8");
  const marker = installer.match(/^# noyau: .*launcher.*$/m)?.[0];
  assert.ok(marker, "install.sh writes a launcher marker");
  const launcher = path.join(home, ".local", "bin", "noyau");
  await fs.writeFile(launcher, `#!/bin/sh\n${marker}\nexec node "${app}/bin/noyau.mjs" "$@"\n`);
  const result = await uninstall({ appDir: app, implementation: linux(), home, env: {}, log: () => {} });
  assert.ok(result.removed.includes(launcher));
});

test("uninstall: stops the server started without a service from the app, and only that one", async () => {
  const home = await tmp();
  const app = path.join(defaultPrefix(home, {}), "app");
  await fs.mkdir(path.join(app, "bin"), { recursive: true });
  const processes = async () => [
    { pid: 4100, command: `/opt/node/bin/node ${app}/bin/noyau.mjs start --data ${home}/.noyau/data` },
    { pid: 4101, command: `/opt/node/bin/node ${app}/bin/noyau.mjs doctor` },
    { pid: 4102, command: "/opt/node/bin/node /home/dev/noyau/bin/noyau.mjs start" },
    { pid: process.pid, command: `node ${app}/bin/noyau.mjs start` },
  ];
  const killed = [];
  const result = await uninstall({ appDir: app, implementation: linux(), home, env: {}, log: () => {}, processes, kill: (pid, signal) => killed.push([pid, signal]) });
  assert.deepEqual(killed, [[4100, "SIGTERM"]]);
  assert.ok(result.removed.includes("server (process 4100)"));
  const outside = [];
  await uninstall({ appDir: path.join(home, "dev", "noyau"), implementation: linux(), home, env: {}, log: () => {}, processes, kill: (pid) => outside.push(pid) });
  assert.deepEqual(outside, []);
});

test("uninstall: never deletes a repo outside the prefix nor a foreign link", async () => {
  const home = await tmp();
  const repo = path.join(home, "dev", "noyau");
  await fs.mkdir(repo, { recursive: true });
  await fs.mkdir(path.join(home, ".local", "bin"), { recursive: true });
  await fs.symlink("/usr/bin/env", path.join(home, ".local", "bin", "noyau"));
  const logs = [];
  const result = await uninstall({ appDir: repo, implementation: linux(), home, env: {}, log: (line) => logs.push(line) });
  assert.equal(await fs.access(repo).then(() => true, () => false), true);
  assert.equal(await fs.lstat(path.join(home, ".local", "bin", "noyau")).then(() => true, () => false), true);
  assert.ok(logs.some((line) => line.includes("Application left in place")));
  assert.ok(!result.removed.includes(repo));
});

test("uninstall: a refused service is kept without blocking the rest", async () => {
  const home = await tmp();
  const logs = [];
  const svc = service({ uninstall: async () => { throw new Error("unité étrangère"); } });
  await uninstall({ appDir: path.join(home, ".noyau", "app"), implementation: linux(svc), home, env: {}, log: (line) => logs.push(line) });
  assert.ok(logs.some((line) => line.startsWith("Service left in place: unité étrangère")));
});

test("terminalQr: square, surrounded by light background, rows of equal width", () => {
  const lines = terminalQr("https://192.0.2.10:4243").split("\n");
  const width = [...lines[0]].length;
  assert.ok(lines.every((line) => [...line].length === width));
  assert.match(lines[0], /^█+$/);
  assert.ok(lines.some((line) => /[ ▀▄]/.test(line)));
});

test("parseArgs: options of the new commands", () => {
  assert.deepEqual(parseArgs(["uninstall", "--purge", "-y"]), { _: ["uninstall"], purge: true, y: true });
  assert.deepEqual(parseArgs(["doctor", "--json", "--port=5000"]), { _: ["doctor"], json: true, port: "5000" });
  assert.deepEqual(parseArgs(["open", "--print", "--data", "/srv/noyau"]), { _: ["open"], print: true, data: "/srv/noyau" });
});

async function fakeEngineInstaller(run) {
  const { createEngineInstaller } = await import("../apps/server/engine-install.js");
  const { EventEmitter } = await import("node:events");
  const spawned = [];
  const installer = createEngineInstaller({
    home: "/home/test",
    env: { PATH: "/usr/bin" },
    run,
    spawnProcess: (command, args, options) => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      spawned.push({ command, args, path: options.env.PATH, child });
      return child;
    },
  });
  const ended = async (id) => {
    for (let turn = 0; turn < 1000 && installer.status(id).state === "running"; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    return installer.status(id);
  };
  return { installer, spawned, ended };
}

test("engine install: fixed commands, unknown ones refused, log and end", async () => {
  const checked = [];
  const { installer, spawned, ended } = await fakeEngineInstaller(async (binary, args) => { checked.push([binary, args]); return { stdout: "codex-cli 0.180.0\n", stderr: "" }; });
  assert.throws(() => installer.start("rm -rf /"), /cannot be installed from Noyau/);
  assert.throws(() => installer.start("antigravity"), /cannot be installed from Noyau/);
  assert.equal(installer.status("codex").state, "idle");
  assert.equal(installer.start("codex").state, "running");
  installer.start("codex");
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].args, ["install", "-g", "--prefix", "/home/test/.local", "@openai/codex"]);
  assert.match(spawned[0].path, /^\/home\/test\/\.local\/bin:/);
  spawned[0].child.stdout.emit("data", "added 1 package\n");
  assert.deepEqual(checked, []);
  spawned[0].child.emit("close", 0);
  const done = await ended("codex");
  assert.equal(done.state, "done");
  assert.match(done.log, /added 1 package/);
  assert.deepEqual(checked, [["/home/test/.local/bin/codex", ["--version"]]]);
});

test("engine install: an installed CLI that does not start is a failure, with the reason in the log", async () => {
  const { installer, spawned, ended } = await fakeEngineInstaller(async () => { throw Object.assign(new Error("Command failed"), { stderr: "Error: Illegal instruction\n" }); });
  installer.start("codex");
  spawned[0].child.emit("close", 0);
  const failed = await ended("codex");
  assert.equal(failed.state, "failed");
  assert.equal(failed.code, 1);
  assert.match(failed.log, /Illegal instruction/);
  assert.equal(spawned.length, 1);
});

test("startBlockers: missing tmux or git blocks noyau start with the install command", async () => {
  const { startBlockers } = await import("../apps/server/cli-doctor.js");
  const system = { packageManager: "apt" };
  assert.deepEqual(await startBlockers({ find: async () => "/usr/bin/x", system }), []);
  const lines = await startBlockers({ find: async (name) => (name === "tmux" ? null : "/usr/bin/git"), system });
  assert.deepEqual(lines, ["tmux is required (agents run in tmux): sudo apt install -y tmux"]);
});
