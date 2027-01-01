// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runDoctor } from "../apps/server/cli-doctor.js";
import { update, uninstall, defaultPrefix } from "../apps/server/cli-maintenance.js";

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

test("startBlockers: missing tmux or git blocks noyau start with the install command", async () => {
  const { startBlockers } = await import("../apps/server/cli-doctor.js");
  const system = { packageManager: "apt" };
  assert.deepEqual(await startBlockers({ find: async () => "/usr/bin/x", system }), []);
  const lines = await startBlockers({ find: async (name) => (name === "tmux" ? null : "/usr/bin/git"), system });
  assert.deepEqual(lines, ["tmux is required (agents run in tmux): sudo apt install -y tmux"]);
});
