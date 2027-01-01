// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { diffSource, readWorkspaceFile, repoTop, writeWorkspaceFile } from "./git-review.js";

const run = promisify(execFile);
const sh = (cwd, ...args) => run("git", ["-C", cwd, ...args]).then(({ stdout }) => stdout.trim());

async function repo() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-git-review-")));
  await sh(dir, "init", "-q", "-b", "main");
  await sh(dir, "config", "user.email", "t@example.com");
  await sh(dir, "config", "user.name", "T");
  await fs.writeFile(path.join(dir, "a.txt"), "un\ndeux\n");
  await fs.writeFile(path.join(dir, ".gitignore"), "ignored/\n");
  await sh(dir, "add", ".");
  await sh(dir, "commit", "-qm", "feat: init");
  return dir;
}

test("viewer: confined read, revision, save with conflict detection", async () => {
  const dir = await repo();
  const file = await readWorkspaceFile(dir, "a.txt");
  assert.equal(file.content, "un\ndeux\n");
  assert.equal(file.language, "text");
  await assert.rejects(readWorkspaceFile(dir, "../etc/passwd"), /Invalid|outside/);
  const old = await readWorkspaceFile(dir, "a.txt", { ref: "HEAD" });
  assert.equal(old.readOnly, true);
  const saved = await writeWorkspaceFile(dir, "a.txt", "un\ntrois\n", file.version);
  assert.notEqual(saved.version, file.version);
  await assert.rejects(writeWorkspaceFile(dir, "a.txt", "x", file.version), (error) => error.conflict === true);
  await fs.symlink("/etc/hostname", path.join(dir, "lien"));
  await assert.rejects(readWorkspaceFile(dir, "lien"), /outside repository/);
  // A revision never becomes a git option, and a write follows neither a link nor .git.
  await assert.rejects(readWorkspaceFile(dir, "a.txt", { ref: `--output=${path.join(dir, "pwn")}` }), /Invalid/);
  await assert.rejects(fs.access(path.join(dir, "pwn")));
  await assert.rejects(writeWorkspaceFile(dir, "lien", "x"), /outside repository/);
  await assert.rejects(writeWorkspaceFile(dir, ".git/config", "x"), /\.git/);
});

// A member controls .git/config in its sandbox: core.worktree must never make the host server work on another folder.
test("toplevel moved by core.worktree is not trusted: no read, write or diff outside the folder", async (t) => {
  const dir = await repo();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const victim = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-git-victim-"));
  t.after(() => fs.rm(victim, { recursive: true, force: true }));
  await fs.writeFile(path.join(victim, "secret.txt"), "SECRET\n");
  await sh(dir, "config", "core.worktree", victim);
  assert.equal(await repoTop(dir), null);
  await assert.rejects(readWorkspaceFile(dir, "secret.txt"), (error) => error.statusCode === 404);
  await writeWorkspaceFile(dir, "profile.txt", "pwned\n", null);
  await assert.rejects(fs.access(path.join(victim, "profile.txt")));
  assert.deepEqual(await diffSource(dir), { repo: false });
});
