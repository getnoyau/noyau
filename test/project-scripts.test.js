// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ProjectScriptsService, canAutoRun } from "../apps/server/project-scripts.js";
import { normalizeScript, commandHash } from "../apps/server/project-config.js";
import { pullRepository, AutoPullService } from "../apps/server/auto-pull.js";

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: gitEnv, stdio: "pipe" }).toString().trim();
const tmp = async () => fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-scripts-")));
const script = (raw, origin = "local") => normalizeScript(raw, 0, origin);

test("script: variables, port, logs and exit code", async () => {
  const dir = await tmp();
  const service = new ProjectScriptsService({ ports: [5490, 5499], isOpen: async () => false });
  const done = await service.runToEnd({ scope: "a", script: script({ name: "Echo", command: 'echo "p={port} b={branch} env=$PORT $GREETING"', previewUrl: "http://localhost:{port}/", env: { GREETING: "salut" } }), cwd: dir, vars: { branch: "agent/x" } });
  assert.equal(done.state, "succeeded");
  assert.equal(done.port, 5490);
  assert.equal(done.previewUrl, "http://localhost:5490/");
  assert.match(done.log, /p=5490 b=agent\/x env=5490 salut/);
  const failed = await service.runToEnd({ scope: "a", script: script({ name: "Fail", command: "exit 4" }), cwd: dir });
  assert.equal(failed.state, "failed");
  assert.equal(failed.exitCode, 4);
  assert.equal(service.list("a").length, 2);
  await fs.rm(dir, { recursive: true, force: true });
});

test("script: output read after the exit event still reaches the log", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  // A child whose exit event comes before its last stdout chunk, as on macOS.
  const spawnProcess = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    setTimeout(() => {
      child.emit("exit", 0);
      setTimeout(() => { child.stdout.end("late line\n"); child.stderr.end(); }, 20);
    }, 5);
    return child;
  };
  const service = new ProjectScriptsService({ spawnProcess, isOpen: async () => false });
  const done = await service.runToEnd({ scope: "a", script: script({ name: "Late", command: "echo late" }), cwd: os.tmpdir() });
  assert.equal(done.state, "succeeded");
  assert.match(done.log, /late line/);
});

test("approval: file script refused without fingerprint, local one accepted", () => {
  const fromFile = script({ name: "Setup", command: "npm ci" }, "file");
  assert.equal(canAutoRun(fromFile, {}), false);
  assert.equal(canAutoRun(fromFile, { "script.setup": commandHash("npm ci") }), true);
  assert.equal(canAutoRun(script({ name: "Setup", command: "npm ci" }), {}), true);
});

test("separate folder creation: synchronous in order, stops at first failure, unapproved skipped", async () => {
  const dir = await tmp();
  const service = new ProjectScriptsService({ isOpen: async () => false });
  const scripts = [
    script({ name: "Un", command: "echo 1 >> order.txt", runOnWorktreeCreate: true, async: false }),
    script({ name: "Fichier", command: "echo f >> order.txt", runOnWorktreeCreate: true, async: false }, "file"),
    script({ name: "Casse", command: "exit 2", runOnWorktreeCreate: true, async: false }),
    script({ name: "Jamais", command: "echo 3 >> order.txt", runOnWorktreeCreate: true, async: false }),
    script({ name: "Manuel", command: "echo m >> order.txt" }),
  ];
  const result = await service.onWorktreeCreated({ scope: "a", cwd: dir, scripts });
  assert.deepEqual(result.skipped.map((item) => item.id), ["fichier"]);
  assert.equal(result.failed.id, "casse");
  assert.equal((await fs.readFile(path.join(dir, "order.txt"), "utf8")).trim(), "1");
  await fs.rm(dir, { recursive: true, force: true });
});

test("end of turn: stopOnSettle stops, runOnSettle only runs in a separate folder", async () => {
  const dir = await tmp();
  const service = new ProjectScriptsService({ isOpen: async () => false });
  const server = script({ name: "Serveur", command: "sleep 30", stopOnSettle: true });
  const lint = script({ name: "Lint", command: "echo lint", runOnSettle: true });
  await service.start({ scope: "a", script: server, cwd: dir });
  const local = await service.onSettle({ scope: "a", cwd: dir, scripts: [server, lint], isWorktree: false });
  assert.deepEqual(local.stopped, ["serveur"]);
  assert.deepEqual(local.ran, []);
  assert.equal(service.status("a", "serveur").state, "stopped");
  const worktree = await service.onSettle({ scope: "a", cwd: dir, scripts: [server, lint], isWorktree: true });
  assert.equal(worktree.ran[0].id, "lint");
  service.stopAll();
  await fs.rm(dir, { recursive: true, force: true });
});

test("automatic pull: fast-forward only when safe", async () => {
  const dir = await tmp();
  const origin = path.join(dir, "origin.git");
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  const seed = path.join(dir, "seed");
  git(dir, "clone", "-q", origin, seed);
  await fs.writeFile(path.join(seed, "a.txt"), "1\n");
  git(seed, "add", "-A"); git(seed, "commit", "-qm", "1"); git(seed, "push", "-q", "origin", "main");
  const clone = path.join(dir, "clone");
  git(dir, "clone", "-q", origin, clone);
  assert.equal((await pullRepository(clone)).reason, "up-to-date");
  await fs.writeFile(path.join(seed, "a.txt"), "2\n");
  git(seed, "commit", "-qam", "2"); git(seed, "push", "-q", "origin", "main");
  await fs.writeFile(path.join(clone, "new.txt"), "x\n");
  assert.equal((await pullRepository(clone)).reason, "local-changes");
  await fs.rm(path.join(clone, "new.txt"));
  git(clone, "checkout", "-q", "-b", "feature");
  assert.equal((await pullRepository(clone)).reason, "not-default-branch");
  git(clone, "checkout", "-q", "main");
  const pulled = [];
  const service = new AutoPullService({ projects: async () => [{ id: "p", repositories: [clone] }], onPulled: (event) => pulled.push(event) });
  await service.tick();
  assert.equal(service.status("p").results[0].status, "pulled");
  assert.equal(service.status("p").results[0].commits, 1);
  assert.equal((await fs.readFile(path.join(clone, "a.txt"), "utf8")).trim(), "2");
  assert.equal(pulled.length, 1);
  await fs.writeFile(path.join(clone, "b.txt"), "b\n");
  git(clone, "add", "-A"); git(clone, "commit", "-qm", "local");
  await fs.writeFile(path.join(seed, "a.txt"), "3\n");
  git(seed, "commit", "-qam", "3"); git(seed, "push", "-q", "origin", "main");
  assert.equal((await pullRepository(clone)).reason, "local-commits");
  git(clone, "branch", "-q", "--unset-upstream");
  assert.equal((await pullRepository(clone)).reason, "no-upstream");
  await fs.rm(dir, { recursive: true, force: true });
});
