// SPDX-License-Identifier: AGPL-3.0-only
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runDoctor, formatDoctor, nodeSupported } from "../server/cli-doctor.js";
import { update, uninstall, defaultPrefix } from "../server/cli-maintenance.js";
import { terminalQr } from "../server/terminal-qr.js";
import { parseArgs } from "../bin/noyau.mjs";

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

test("doctor : tout est prêt quand tout est présent", async () => {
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

test("doctor : chaque problème vient avec sa solution", async () => {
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
  for (const check of checks.filter((item) => item.level !== "ok")) assert.ok(check.fix, `solution manquante pour ${check.id}`);
  const text = formatDoctor(checks);
  assert.match(text, /✗ tmux absent/);
  assert.match(text, /→ sudo apt install -y tmux/);
  assert.match(text, /3 problèmes à corriger, 4 avertissements\./);
});

test("doctor : service installé mais muet", async () => {
  const dir = await tmp();
  const svc = service({ status: async () => ({ kind: "systemd", installed: true, active: false, state: "failed" }) });
  const checks = await runDoctor(doctorOptions(dir, { implementation: linux(svc), probe: async () => null, run: async () => ({ stdout: "yes\n" }) }));
  const server = checks.find((check) => check.id === "server");
  assert.equal(server.level, "error");
  assert.match(server.fix, /journalctl --user -u noyau/);
});

test("update --main : pull, dépendances, build puis redémarrage du service installé", async () => {
  const app = await tmp();
  await fs.mkdir(path.join(app, ".git"));
  await fs.writeFile(path.join(app, "package.json"), JSON.stringify({ version: "1.0.0" }));
  const calls = [];
  const svc = service({ status: async () => ({ installed: true }) });
  const result = await update({ appDir: app, implementation: linux(svc), main: true, run: async (command, args) => calls.push([command, ...args].join(" ")), log: () => {} });
  assert.deepEqual(calls.map((call) => call.split(" ").slice(0, 4).join(" ")), [`git -C ${app} pull`, `env NOYAU_SKIP_PREPARE=1 npm --prefix`, `npm --prefix ${app} run`, "systemctl --user restart noyau"]);
  assert.equal(result.restarted, true);
});

test("update : refuse un dossier qui n'est pas un dépôt git", async () => {
  const app = await tmp();
  await assert.rejects(update({ appDir: app, implementation: linux(), run: async () => {}, log: () => {}, env: {} }), /pas un dépôt git/);
  await assert.rejects(update({ appDir: app, implementation: linux(), main: true, run: async () => {}, log: () => {} }), /pas un dépôt git/);
});

test("uninstall : retire l'installation, garde les données sans --purge", async () => {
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

test("uninstall : retire le lanceur sh de l'installeur, jamais un script étranger", async () => {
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

test("uninstall : arrête le serveur lancé sans service depuis l'application, et lui seul", async () => {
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
  assert.ok(result.removed.includes("serveur (processus 4100)"));
  const outside = [];
  await uninstall({ appDir: path.join(home, "dev", "noyau"), implementation: linux(), home, env: {}, log: () => {}, processes, kill: (pid) => outside.push(pid) });
  assert.deepEqual(outside, []);
});

test("uninstall : ne supprime jamais un dépôt hors du préfixe ni un lien étranger", async () => {
  const home = await tmp();
  const repo = path.join(home, "dev", "noyau");
  await fs.mkdir(repo, { recursive: true });
  await fs.mkdir(path.join(home, ".local", "bin"), { recursive: true });
  await fs.symlink("/usr/bin/env", path.join(home, ".local", "bin", "noyau"));
  const logs = [];
  const result = await uninstall({ appDir: repo, implementation: linux(), home, env: {}, log: (line) => logs.push(line) });
  assert.equal(await fs.access(repo).then(() => true, () => false), true);
  assert.equal(await fs.lstat(path.join(home, ".local", "bin", "noyau")).then(() => true, () => false), true);
  assert.ok(logs.some((line) => line.includes("Application laissée en place")));
  assert.ok(!result.removed.includes(repo));
});

test("uninstall : un service refusé est conservé sans bloquer le reste", async () => {
  const home = await tmp();
  const logs = [];
  const svc = service({ uninstall: async () => { throw new Error("unité étrangère"); } });
  await uninstall({ appDir: path.join(home, ".noyau", "app"), implementation: linux(svc), home, env: {}, log: (line) => logs.push(line) });
  assert.ok(logs.some((line) => line.startsWith("Service conservé : unité étrangère")));
});

test("terminalQr : carré, entouré de fond clair, lignes de même largeur", () => {
  const lines = terminalQr("https://192.0.2.10:4243").split("\n");
  const width = [...lines[0]].length;
  assert.ok(lines.every((line) => [...line].length === width));
  assert.match(lines[0], /^█+$/);
  assert.ok(lines.some((line) => /[ ▀▄]/.test(line)));
});

test("parseArgs : options des nouvelles commandes", () => {
  assert.deepEqual(parseArgs(["uninstall", "--purge", "-y"]), { _: ["uninstall"], purge: true, y: true });
  assert.deepEqual(parseArgs(["doctor", "--json", "--port=5000"]), { _: ["doctor"], json: true, port: "5000" });
  assert.deepEqual(parseArgs(["open", "--print", "--data", "/srv/noyau"]), { _: ["open"], print: true, data: "/srv/noyau" });
});

test("installation d'un moteur : commandes fixes, refus des inconnus, journal et fin", async () => {
  const { createEngineInstaller } = await import("../server/engine-install.js");
  const { EventEmitter } = await import("node:events");
  const spawned = [];
  let child;
  const installer = createEngineInstaller({
    home: "/home/test",
    env: { PATH: "/usr/bin" },
    spawnProcess: (command, args, options) => {
      spawned.push({ command, args, path: options.env.PATH });
      child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      return child;
    },
  });
  assert.throws(() => installer.start("rm -rf /"), /ne s'installe pas/);
  assert.throws(() => installer.start("antigravity"), /ne s'installe pas/);
  assert.equal(installer.status("codex").state, "idle");
  assert.equal(installer.start("codex").state, "running");
  installer.start("codex");
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].args, ["install", "-g", "--prefix", "/home/test/.local", "@openai/codex"]);
  assert.match(spawned[0].path, /^\/home\/test\/\.local\/bin:/);
  child.stdout.emit("data", "added 1 package\n");
  child.emit("close", 0);
  const done = installer.status("codex");
  assert.equal(done.state, "done");
  assert.match(done.log, /added 1 package/);
});

test("startBlockers : tmux ou git absent bloque noyau start avec la commande d'installation", async () => {
  const { startBlockers } = await import("../server/cli-doctor.js");
  const system = { packageManager: "apt" };
  assert.deepEqual(await startBlockers({ find: async () => "/usr/bin/x", system }), []);
  const lines = await startBlockers({ find: async (name) => (name === "tmux" ? null : "/usr/bin/git"), system });
  assert.deepEqual(lines, ["tmux est requis (les agents tournent dans tmux) : sudo apt install -y tmux"]);
});
