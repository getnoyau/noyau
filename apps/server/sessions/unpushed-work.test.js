// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { hasUnpushedWork } from "./unpushed-work.js";

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Alex", "-c", "user.email=alex@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

async function repository(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-unpushed-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const main = path.join(dir, "main"), tree = path.join(dir, "tree"), remote = path.join(dir, "remote.git");
  git(dir, "init", "--bare", "-q", remote);
  git(dir, "init", "-q", "-b", "main", main);
  git(main, "commit", "-q", "--allow-empty", "-m", "start");
  git(main, "remote", "add", "origin", remote);
  git(main, "push", "-q", "origin", "main");
  git(main, "worktree", "add", "-q", "-b", "feat/x", tree);
  return { main, tree };
}

test("a clean worktree holds nothing; a new file, then a commit not pushed, does", async (t) => {
  const { main, tree } = await repository(t);
  const entry = { cwd: tree };
  assert.equal(await hasUnpushedWork(entry), false);
  await fs.writeFile(path.join(tree, "new.txt"), "work");
  assert.equal(await hasUnpushedWork(entry), true);
  git(tree, "add", "."); git(tree, "commit", "-q", "-m", "work");
  assert.equal(await hasUnpushedWork(entry), true);
  assert.equal(await hasUnpushedWork({ cwd: main, worktree: { path: tree, base: "main" } }), true);
  git(main, "merge", "-q", "feat/x");
  assert.equal(await hasUnpushedWork({ cwd: main, worktree: { path: tree, base: "main" } }), false, "merged into its base");
  assert.equal(await hasUnpushedWork(entry), true, "main itself is not pushed");
  git(tree, "push", "-q", "origin", "feat/x");
  assert.equal(await hasUnpushedWork(entry), false);
});

test("a shared folder, a folder without git and a removed worktree do not keep an agent", async (t) => {
  const { main } = await repository(t);
  await fs.writeFile(path.join(main, "someone-else.txt"), "work");
  assert.equal(await hasUnpushedWork({ cwd: main }), false);
  assert.equal(await hasUnpushedWork({ cwd: os.tmpdir() }), false);
  assert.equal(await hasUnpushedWork({ cwd: main, worktree: { path: path.join(main, "gone"), base: "main" } }), false);
});

test("a git that fails on its worktree is an error, never an empty answer", async (t) => {
  const { tree } = await repository(t);
  await assert.rejects(hasUnpushedWork({ worktree: { path: tree } }, async () => { throw new Error("timed out"); }), /timed out/);
});
