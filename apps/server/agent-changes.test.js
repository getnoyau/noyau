// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { discardChanges, inspectChanges, mergeChanges, undoState } from "./agent-changes.js";
import { createAgentWorktree } from "./agent-tools.js";

const run = promisify(execFile);
const git = (cwd, ...args) => run("git", ["-C", cwd, ...args]).then(({ stdout }) => stdout.trim());

async function repo() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-changes-"));
  const main = path.join(root, "app");
  await fs.mkdir(main);
  await git(main, "init", "-q", "-b", "main");
  await git(main, "config", "user.email", "t@example.com");
  await git(main, "config", "user.name", "T");
  await fs.writeFile(path.join(main, "a.txt"), "un\ndeux\n");
  await git(main, "add", ".");
  await git(main, "commit", "-qm", "init");
  return { root, main };
}

test("agent branch: commits, diff, untracked file, then merge into main", async () => {
  const { main } = await repo();
  const tree = await createAgentWorktree(main, "Relecteur");
  await fs.writeFile(path.join(tree.path, "a.txt"), "un\nDEUX\n");
  await git(tree.path, "commit", "-qam", "change a");
  await fs.writeFile(path.join(tree.path, "neuf.txt"), "x\n");
  let info = await inspectChanges(tree.path);
  assert.equal(info.base, "main");
  assert.equal(info.branch, "agent/relecteur");
  assert.equal(info.onBranch, true);
  assert.equal(info.separate, true);
  assert.equal(info.commits.length, 1);
  assert.deepEqual(info.files.map((file) => [file.path, file.status]), [["a.txt", "modified"], ["neuf.txt", "untracked"]]);
  assert.match(info.files[0].patch, /^\+DEUX$/m);
  await assert.rejects(mergeChanges(tree.path), /uncommitted changes/);
  await fs.rm(path.join(tree.path, "neuf.txt"));
  const result = await mergeChanges(tree.path);
  assert.equal(result.merged, true);
  assert.equal(result.pushed, false);
  assert.equal(await fs.readFile(path.join(main, "a.txt"), "utf8"), "un\nDEUX\n");
  info = await inspectChanges(tree.path);
  assert.equal(info.files.length, 0);
});

test("conflict: merge aborted, main folder intact", async () => {
  const { main } = await repo();
  const tree = await createAgentWorktree(main, "Conflit");
  await fs.writeFile(path.join(tree.path, "a.txt"), "agent\n");
  await git(tree.path, "commit", "-qam", "agent");
  await fs.writeFile(path.join(main, "a.txt"), "humain\n");
  await git(main, "commit", "-qam", "humain");
  await assert.rejects(mergeChanges(tree.path), /Conflict with main/);
  assert.equal(await git(main, "status", "--porcelain"), "");
  assert.equal(await fs.readFile(path.join(main, "a.txt"), "utf8"), "humain\n");
});

// The member's .git/config can point core.worktree at a host folder (e.g. its sandbox HOME, mounted at the same path).
test("core.worktree pointing outside the agent folder: no changes read, no stash of the foreign folder", async (t) => {
  const { root, main } = await repo();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const victim = path.join(root, "victim");
  await fs.mkdir(victim);
  await fs.writeFile(path.join(victim, "secret.txt"), "SECRET\n");
  await git(main, "config", "core.worktree", victim);
  assert.deepEqual(await inspectChanges(main), { repo: false });
  assert.deepEqual(await undoState(main), { rewind: false, discard: false });
  await assert.rejects(discardChanges(main), /outside the agent's folder/);
  assert.equal(await fs.readFile(path.join(victim, "secret.txt"), "utf8"), "SECRET\n");
});
