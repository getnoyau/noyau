// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bwrapArgs, probeBwrap } from "./project-sandbox.js";
import { configureProjectExec, projectExecFile } from "./project-exec.js";

async function tempDir(t, prefix = "noyau-sandbox-", parent = os.tmpdir()) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(parent, prefix)));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

const pairs = (args, flag) => args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));

test("bwrap argv: a project inside a masked folder stays accessible, a secret inside the project stays masked", () => {
  const args = bwrapArgs({ writable: ["/data/scratch/a", "/home/u"], hidden: ["/data", "/home/u/.ssh", "/missing"], readable: ["/data/mirrors/p.git"], exists: (item) => item !== "/missing", isDir: () => true });
  const at = (flag, value) => args.findIndex((arg, index) => arg === flag && args[index + 1] === value);
  // Masks come after the home-folder bind (so .ssh stays hidden) and are followed by the project inside the data folder.
  assert.ok(at("--bind", "/home/u") < at("--tmpfs", "/home/u/.ssh"));
  assert.ok(at("--tmpfs", "/data") < args.lastIndexOf("/data/scratch/a") - 1);
  assert.equal(pairs(args, "--bind").filter((item) => item === "/data/scratch/a").length, 2);
  assert.ok(at("--ro-bind", "/data/mirrors/p.git") > at("--tmpfs", "/data"));
  assert.ok(!args.includes("/missing"));
});

test("real sandbox: writes in the project, sees neither Noyau data nor ~/.ssh", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const project = path.join(root, "project");
  const dataDir = path.join(root, "data");
  const home = path.join(root, "home");
  await fs.mkdir(project); await fs.mkdir(dataDir); await fs.mkdir(path.join(home, ".ssh"), { recursive: true });
  await fs.writeFile(path.join(dataDir, "secret"), "s");
  await fs.writeFile(path.join(home, ".ssh", "id_ed25519"), "k");
  await fs.writeFile(path.join(root, "outside"), "o");
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir, home, policyFor: (dir) => (dir.startsWith(project) ? { trusted: false, rootPath: project } : null) } });
  t.after(() => configureProjectExec({}));
  // The test folder sits in /tmp, which is private in the sandbox: the host file is neither visible nor changed.
  const script = `echo ok > written; ls "${dataDir}"; ls "${home}/.ssh"; cat "${root}/outside" 2>/dev/null || echo hidden; echo x > "${root}/outside" 2>/dev/null`;
  const { stdout } = await projectExecFile("/bin/sh", ["-c", script], { cwd: project });
  assert.equal(await fs.readFile(path.join(project, "written"), "utf8"), "ok\n");
  assert.equal(stdout.trim(), "hidden");
  assert.equal(await fs.readFile(path.join(root, "outside"), "utf8"), "o");
  // Outside any project the command runs as before.
  await projectExecFile("/bin/sh", ["-c", `echo free > "${root}/outside"`], { cwd: root });
  assert.equal(await fs.readFile(path.join(root, "outside"), "utf8"), "free\n");
});

const commitId = ["-c", "user.name=t", "-c", "user.email=t@t"];
function gitRepo(dir) {
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, ...commitId, "commit", "-q", "--allow-empty", "-m", "init"]);
  return dir;
}

test("real sandbox: another project's separate folder next to this one's stays read-only", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const [mine, theirs] = ["mine", "theirs"].map((name) => gitRepo(path.join(root, name)));
  const folder = path.join(root, ".noyau-worktrees");
  execFileSync("git", ["-C", mine, "worktree", "add", "-q", "-b", "a", path.join(folder, "mine-a")]);
  execFileSync("git", ["-C", theirs, "worktree", "add", "-q", "-b", "a", path.join(folder, "theirs-a")]);
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir: path.join(root, "data"), home: path.join(root, "home"), policyFor: () => ({ trusted: false, rootPath: mine }) } });
  t.after(() => configureProjectExec({}));
  await projectExecFile("/bin/sh", ["-c", `touch "${folder}/mine-a/ok"; touch "${folder}/theirs-a/no" 2>/dev/null; true`], { cwd: mine });
  assert.ok(await fs.stat(path.join(folder, "mine-a", "ok")));
  await assert.rejects(fs.stat(path.join(folder, "theirs-a", "no")));
  await projectExecFile("git", ["-C", mine, "worktree", "add", "-q", "-b", "b", path.join(folder, "mine-b")]);
  await projectExecFile("git", ["-C", mine, "worktree", "remove", "--force", path.join(folder, "mine-a")]);
  await assert.rejects(fs.stat(path.join(folder, "mine-a")));
});

test("a project command runs without Noyau's secrets, whether or not options.env is given", async (t) => {
  const previous = process.env.NOYAU_TOKEN;
  process.env.NOYAU_TOKEN = "must-stay-inside";
  t.after(() => { if (previous === undefined) delete process.env.NOYAU_TOKEN; else process.env.NOYAU_TOKEN = previous; configureProjectExec(); });
  configureProjectExec();
  for (const options of [{}, { env: { ...process.env } }]) {
    const { stdout } = await projectExecFile(process.execPath, ["-p", "String(process.env.NOYAU_TOKEN)"], options);
    assert.equal(stdout.trim(), "undefined");
  }
});
