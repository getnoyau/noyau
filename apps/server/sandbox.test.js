// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { bwrapAvailable, referencedFiles, sandboxCommand, SCOPE_SCRIPT as SCOPE, scopePrefix, strictMounts } from "./sandbox.js";

const base = { hostHome: "/home/u", root: "/home/u/noyau", dataDir: "/home/u/noyau/.data", home: "/home/u/noyau/.data/sandbox-homes/p1", uid: 1000, exists: () => true, realpath: (p) => p };
const pairs = (args, flag) => args.flatMap((value, index) => (value === flag ? [`${args[index + 1]}>${args[index + 2]}`] : []));

test("isolates the HOME, the data, the worktrees and the machine's tmux", () => {
  const args = sandboxCommand(["claude", "--settings", "/home/u/noyau/.data/agent-settings/a.json"], { ...base, cwd: "/home/u/work/site", readable: ["/home/u/noyau/.data/agent-settings/a.json"] });
  assert.equal(args[0], "bwrap");
  assert.ok(pairs(args, "--bind").includes("/home/u/noyau/.data/sandbox-homes/p1>/home/u"));
  for (const dir of ["/tmp", "/run/user/1000", "/home/u/noyau/.data", "/home/u/noyau/.noyau-worktrees"]) assert.ok(args.join(" ").includes(`--tmpfs ${dir}`), dir);
  assert.ok(pairs(args, "--ro-bind").includes("/home/u/noyau/.data/agent-settings/a.json>/home/u/noyau/.data/agent-settings/a.json"));
  assert.ok(pairs(args, "--bind").includes("/home/u/work/site>/home/u/work/site"));
  assert.ok(args.includes("--unsetenv") && args[args.indexOf("TMUX") - 1] === "--unsetenv");
  assert.deepEqual(args.slice(args.indexOf("--") + 1), ["claude", "--settings", "/home/u/noyau/.data/agent-settings/a.json"]);
  // The working folder is mounted after the HOME and the data, otherwise they would cover it.
  assert.ok(args.lastIndexOf("/home/u/work/site") > args.indexOf("/home/u/noyau/.data"));
});

test("an empty shell becomes bash in the sandbox", () => {
  const args = sandboxCommand([], { ...base, cwd: "/home/u/work" });
  assert.deepEqual(args.slice(args.indexOf("--") + 1), ["/bin/bash", "-l"]);
});

test("refuses a working folder that would expose the machine", () => {
  for (const cwd of ["/", "/home", "/home/u", "/home/u/noyau", "/home/u/noyau/server", "/home/u/noyau/.data", "/home/u/noyau/.data/sessions", "/home/u/.ssh", "/home/u/.local/share/noyau", "/home/u/noyau/.data/scratch", "/home/u/noyau/.data/project-browsers/p1"]) {
    assert.throws(() => sandboxCommand([], { ...base, cwd }), /working directory is not allowed/, cwd);
  }
  for (const cwd of ["/home/u/noyau/.data/scratch/2026-11-27-x-ab12", "/home/u/noyau/.data/project-files/p/x", "/srv/projets/a"]) assert.doesNotThrow(() => sandboxCommand([], { ...base, cwd }), cwd);
});

test("symlink to the HOME: refused based on its target", () => {
  assert.throws(() => sandboxCommand([], { ...base, cwd: "/home/u/work/lien", realpath: (p) => (p === "/home/u/work/lien" ? "/home/u" : p) }), /working directory is not allowed/);
});

test("engine accounts writable only under the account folders", () => {
  const roots = { accountRoots: ["/home/u/.local/share/noyau/claude-accounts", "/home/u/.local/share/noyau/codex-accounts"] };
  const ok = sandboxCommand(["env", "CLAUDE_CONFIG_DIR=/home/u/.local/share/noyau/claude-accounts/claude-abc", "claude"], { ...base, ...roots, cwd: "/home/u/work" });
  assert.ok(pairs(ok, "--bind").includes("/home/u/.local/share/noyau/claude-accounts/claude-abc>/home/u/.local/share/noyau/claude-accounts/claude-abc"));
  for (const value of ["/home/u/.ssh", "/home/u/.local/share/noyau/claude-accounts", "/home/u/.local/share/noyau/claude-accounts/../../../.."]) {
    const bad = sandboxCommand(["env", `CODEX_HOME=${value}`, "codex"], { ...base, ...roots, cwd: "/home/u/work" });
    assert.ok(!pairs(bad, "--bind").some((pair) => pair.startsWith(`${path.resolve(value)}>`)), value);
  }
});

test("settings files: absolute paths normalized under the prefix", () => {
  assert.deepEqual(referencedFiles(["claude", "--settings", "/d/agent-settings/a.json", "/d/agent-settings/../access-token", "rel.json"], ["/d/agent-settings"]), ["/d/agent-settings/a.json"]);
});

test("real launch: no .data, no HOME, no tmux; write only in the working folder", { skip: process.platform !== "linux" || !bwrapAvailable() }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sandbox-test-"));
  try {
    const root = path.join(tmp, "noyau"); const dataDir = path.join(root, ".data"); const work = path.join(tmp, "work"); const home = path.join(dataDir, "sandbox-homes", "p1");
    for (const dir of [dataDir, work, home]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, "access-token"), "secret");
    fs.mkdirSync(path.join(dataDir, "project-browsers", "p1", "Default"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "project-browsers", "p1", "Default", "Cookies"), "secret");
    fs.writeFileSync(path.join(root, ".env"), "KEY=secret");
    fs.writeFileSync(path.join(root, "README"), "public\n");
    const script = [
      `test ! -e ${dataDir}/access-token && echo data-cache`,
      `test ! -e ${dataDir}/project-browsers && echo navigateurs-caches`,
      `test -z "$(cat ${root}/.env 2>/dev/null)" && echo env-cache`,
      `cat ${root}/README`,
      `touch ${root}/x 2>/dev/null || echo noyau-ro`,
      `touch ${work}/ok && echo work-rw`,
      `test ! -e ${os.homedir()}/.ssh && echo home-propre`,
      `test -z "$TMUX" && ! ls /tmp/tmux-* >/dev/null 2>&1 && echo tmux-cache`,
      "test \"$NOYAU_SANDBOX\" = 1 && echo marque",
    ].join("; ");
    const args = sandboxCommand(["/bin/sh", "-c", script], { cwd: work, home, hostHome: os.homedir(), root, dataDir });
    const result = spawnSync(args[0], args.slice(1), { encoding: "utf8", timeout: 10000 });
    assert.deepEqual(result.stdout.trim().split("\n"), ["data-cache", "navigateurs-caches", "env-cache", "public", "noyau-ro", "work-rw", "home-propre", "tmux-cache", "marque"], result.stderr);
    assert.ok(fs.existsSync(path.join(work, "ok")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("abstract sockets of the machine (X11 screen) closed by Landlock, network kept", { skip: process.platform !== "linux" || !bwrapAvailable() || !scopePrefix() }, async () => {
  const net = await import("node:net");
  const name = `noyau-sandbox-test-${process.pid}`;
  const server = net.createServer((socket) => socket.end("ouvert\n"));
  await new Promise((resolve) => server.listen(`\0${name}`, resolve));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sandbox-test-"));
  try {
    const root = path.join(tmp, "noyau"); const dataDir = path.join(root, ".data"); const work = path.join(tmp, "work"); const home = path.join(dataDir, "sandbox-homes", "p1");
    for (const dir of [dataDir, work, home]) fs.mkdirSync(dir, { recursive: true });
    const probe = `require("net").connect("\\0${name}").on("data", (d) => { process.stdout.write(d); process.exit(0); }).on("error", (e) => { console.log("ferme " + e.code); process.exit(0); })`;
    const run = (prefix) => new Promise((resolve) => {
      const args = sandboxCommand([process.execPath, "-e", probe], { cwd: work, home, hostHome: os.homedir(), root, dataDir, prefix, tools: [path.dirname(path.dirname(process.execPath)), path.dirname(SCOPE)] });
      import("node:child_process").then(({ execFile }) => execFile(args[0], args.slice(1), { timeout: 10000 }, (error, stdout, stderr) => resolve(stdout.trim() || stderr.trim())));
    });
    assert.equal(await run([]), "ouvert");
    assert.match(await run(scopePrefix()), /^ferme E/);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("install (data in ~/.noyau/data, cache in the HOME): a member's draft and project files allowed, the rest refused", () => {
  const installed = { ...base, root: "/home/u/.noyau/app", dataDir: "/home/u/.noyau/data" };
  for (const cwd of ["/home/u/.noyau/data/scratch/2026-11-28-terminal-ab12", "/home/u/.noyau/data/project-files/p/x"]) assert.doesNotThrow(() => sandboxCommand([], { ...installed, cwd }), cwd);
  for (const cwd of ["/home/u/.noyau", "/home/u/.noyau/data", "/home/u/.noyau/data/scratch", "/home/u/.noyau/data/sessions", "/home/u/.noyau/app/server", "/home/u/.ssh"]) assert.throws(() => sandboxCommand([], { ...installed, cwd }), /working directory is not allowed/, cwd);
});

test("engine launched via a link in the HOME (~/bin/claude): the link is mounted after the account's HOME, so visible", () => {
  const args = sandboxCommand(["/home/u/bin/claude"], { ...base, cwd: "/home/u/work", launchers: ["/home/u/bin/claude", "/home/u/.local/bin/claude", "/usr/local/bin/codex"], tools: ["/home/u/.local/share/claude/versions"] });
  const binds = args.map((value, index) => `${value} ${args[index + 1]}`);
  const home = binds.indexOf("--bind /home/u/noyau/.data/sandbox-homes/p1");
  const binary = binds.indexOf("--ro-bind /home/u/bin/claude");
  assert.ok(home >= 0 && binary > home, "lien monté au-dessus de la HOME du compte");
  assert.ok(!binds.includes("--ro-bind /home/u/bin"), "pas tout ~/bin");
  assert.ok(!binds.includes("--ro-bind /home/u/.local/bin/claude"), "déjà dans ~/.local/bin monté en lecture seule : ne pas remonter le lien (bwrap échouerait)");
  assert.ok(!binds.includes("--ro-bind /usr/local/bin/codex"), "hors HOME : déjà visible, pas de montage (bwrap échouerait sur un lien)");
});

test("strict sandbox: no network, the folder above the project read-only, .env files read as empty", () => {
  const { parents, envFiles } = strictMounts({ dirs: ["/home/u/work/site", "/home/u/work/site/sub", "/home/u/notes", "/srv/app"], hostHome: "/home/u", list: (dir) => (dir === "/home/u/work/site" ? [".env", ".env.local", ".envrc", "src"] : []) });
  assert.deepEqual(parents, ["/home/u/work"]);
  assert.deepEqual(envFiles, ["/home/u/work/site/.env", "/home/u/work/site/.env.local"]);

  const plain = sandboxCommand([], { ...base, cwd: "/home/u/work/site" });
  assert.ok(!plain.includes("--unshare-net") && !plain.includes("--remount-ro"));
  const args = sandboxCommand(["claude"], { ...base, cwd: "/home/u/work/site", strict: { netDir: "/home/u/noyau/.data/net-gate/abc" } });
  assert.ok(args.includes("--unshare-net"));
  assert.ok(pairs(args, "--ro-bind").includes("/home/u/noyau/.data/net-gate/abc>/tmp/noyau-net"));
  const tmpfs = args.indexOf("/home/u/work", args.indexOf("--tmpfs"));
  assert.equal(args[tmpfs - 1], "--tmpfs");
  assert.ok(tmpfs < args.indexOf("/home/u/work/site"), "the read-only parent is mounted before the project");
  assert.equal(args[args.indexOf("--remount-ro") + 1], "/home/u/work");
});
