// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDirectoryAllowed } from "./directory-access.js";
import { guardCommand, setHostExecPolicy, targetDirs } from "./host-exec-guard.js";
import { realInside } from "./real-path.js";
import { sandboxCommand } from "./sandbox.js";

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "noyau-path-escape-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("directoryAllowed: a symlink inside a member's project that points at another project is refused", (t) => {
  const tmp = tempDir(t);
  const workspace = path.join(tmp, "workspace"); const mine = path.join(workspace, "mine"); const theirs = path.join(workspace, "theirs"); const secret = path.join(tmp, "host-secret");
  for (const dir of [mine, theirs, secret]) fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(theirs, path.join(mine, "to-theirs"));
  fs.symlinkSync(secret, path.join(mine, "to-host"));
  fs.symlinkSync(tmp, path.join(mine, "to-parent"));
  const projects = { a: { rootPath: mine, profileId: "member" }, b: { rootPath: theirs, profileId: "other" } };
  const allowed = createDirectoryAllowed({
    isAdmin: (id) => id === "admin", allProjects: () => projects, projectRootOf: (project) => project.rootPath,
    projectWritable: (profileId, id) => projects[id].profileId === profileId, allSessions: () => ({}),
    dataDir: path.join(tmp, "data"), scratchOwner: (id) => id, workspaceRoot: workspace,
  });
  assert.equal(allowed("member", mine), true);
  assert.equal(allowed("member", path.join(mine, "src", "new")), true);
  for (const dir of ["to-theirs", "to-host", "to-parent", "to-theirs/sub", "to-host/not-yet"]) assert.equal(allowed("member", path.join(mine, dir)), false, dir);
  assert.equal(allowed("admin", path.join(mine, "to-host")), true);
});

test("sandboxCommand with the real resolver refuses a symlink to the data dir, the HOME or Noyau", (t) => {
  const tmp = tempDir(t);
  const hostHome = path.join(tmp, "home"); const root = path.join(hostHome, "noyau"); const dataDir = path.join(root, ".data"); const home = path.join(dataDir, "sandbox-homes", "p1"); const work = path.join(tmp, "work");
  for (const dir of [home, work]) fs.mkdirSync(dir, { recursive: true });
  for (const [name, target] of [["data", dataDir], ["home", hostHome], ["noyau", root], ["ssh", path.join(hostHome, ".ssh")]]) fs.symlinkSync(target, path.join(work, name));
  for (const name of ["data", "home", "noyau", "ssh", "data/sessions"]) assert.throws(() => sandboxCommand([], { cwd: path.join(work, name), home, hostHome, root, dataDir, exists: () => false }), /working directory is not allowed/, name);
  // Symlinked roots themselves: the real data dir behind a link is still refused.
  fs.symlinkSync(dataDir, path.join(tmp, "data-link"));
  assert.throws(() => sandboxCommand([], { cwd: dataDir, home, hostHome, root, dataDir: path.join(tmp, "data-link"), exists: () => false }), /working directory is not allowed/);
});

test("host exec guard: every tool and every directory-flag form is checked, symlinks resolved", (t) => {
  const tmp = tempDir(t);
  const member = path.join(tmp, "member"); fs.mkdirSync(member);
  fs.symlinkSync(member, path.join(tmp, "innocent"));
  const host = path.join(tmp, "host"); fs.mkdirSync(host);
  const cases = [
    ["git", ["-C", member, "status"]],
    ["git", [`-C${member}`, "status"]],
    ["git", [`--git-dir=${member}/.git`, "log"]],
    ["git", ["--work-tree", member, "checkout", "."]],
    ["make", ["-C", member]],
    ["tar", ["-xf", "a.tar", "-C", member]],
    ["npm", ["--prefix", member, "install"]],
    ["npm", [`--prefix=${member}`, "install"]],
    ["yarn", ["--cwd", member, "install"]],
    ["pnpm", ["--dir", member, "install"]],
    ["pnpm", ["-C", path.join(tmp, "innocent"), "install"]],
    ["/bin/sh", ["-c", `cd ${path.join(tmp, "innocent")} && npm install`]],
    ["/bin/sh", ["-c", `git -C '${member}' pull`]],
    ["git", ["status"], { cwd: path.join(tmp, "innocent") }],
    ["git", ["status"], { cwd: host, env: { ...process.env, GIT_DIR: path.join(member, ".git") } }],
  ];
  for (const [file, args, options = { cwd: host }] of cases) {
    assert.ok(targetDirs(file, args, options).some((dir) => realInside(dir, member)), `${file} ${args.join(" ")}`);
  }
  assert.deepEqual(targetDirs("git", ["status"], { cwd: host }), [host]);
  // An agent already wrapped in bwrap by the server: its --chdir is inside the sandbox, the launcher stays on the host.
  assert.deepEqual(targetDirs("tmux", ["new-session", "-d", "bwrap", "--bind", member, member, "--chdir", member, "--", "zsh"], { cwd: host }), [host]);

  const seen = [];
  setHostExecPolicy((dir, command) => { seen.push(dir); return realInside(dir, member) ? { command: ["bwrap", ...command] } : null; });
  t.after(() => setHostExecPolicy(null));
  for (const [file, args, options = { cwd: host }] of cases) {
    const call = guardCommand(file, args, options);
    assert.ok(call && call[0] === "bwrap", `${file} ${args.join(" ")}`);
  }
  assert.equal(guardCommand("git", ["status"], { cwd: host }), null);
  // The wrapped command never inherits the server's secrets.
  process.env.NOYAU_FAKE_SECRET = "fake-secret-value";
  t.after(() => { delete process.env.NOYAU_FAKE_SECRET; });
  const [, , options] = guardCommand("git", ["-C", member, "status"], { cwd: host });
  assert.equal(options.env.NOYAU_FAKE_SECRET, undefined);
});
