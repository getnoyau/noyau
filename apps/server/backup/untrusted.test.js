// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyRestore, restoreRepository } from "./apply.js";
import { withoutUserInfo } from "./capture.js";
import { newRecoveryKey } from "./format.js";
import { Repository } from "./repository.js";
import { describeSnapshot, stage } from "./restore.js";
import { runBackup } from "./run.js";
import { safeBranch, safeRemoteName, safeRemoteUrl, safeRoot } from "./untrusted.js";

test("only https, ssh and local folders are remotes, and no name reads as an option", () => {
  for (const url of ["https://github.com/a/b.git", "ssh://git@host:22/a/b", "git@github.com:a/b.git", "/srv/repos/b.git"]) assert.ok(safeRemoteUrl(url), url);
  for (const url of ["ext::sh -c id", "fd::3", "http://host/b", "git://host/b", "file:///etc", "-oProxyCommand=id", "--upload-pack=id", "ssh://-oProxyCommand=id/b", "host::b", "relative/path"]) assert.equal(safeRemoteUrl(url), false, url);
  for (const name of ["origin", "up-stream", "a/b"]) assert.ok(safeRemoteName(name), name);
  for (const name of ["-t", "--mirror", "a b", ""]) assert.equal(safeRemoteName(name), false, name);
  for (const name of ["-x", "--orphan", "a..b", "a b", "a:b", "x.lock", "@{u}"]) assert.equal(safeBranch(name), false, name);
  const here = { home: "/home/me", dataDir: "/home/me/.noyau/data", workspaceRoot: "/home/me/projects" };
  for (const folder of ["/home/me/projects/app", "/home/me/code/app", "/srv/app"]) assert.ok(safeRoot(folder, here), folder);
  for (const folder of ["/", "/home", "/home/me", "/home/me/.ssh", "/home/me/.noyau/data/x", "/etc/cron.d", "relative", "/home/me/a/../.ssh"]) assert.equal(safeRoot(folder, here), false, folder);
});

test("a crafted backup writes nothing outside the folders it is restored into", async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-untrusted-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const data = path.join(base, "data");
  const home = path.join(base, "home");
  const workspaceRoot = path.join(base, "work");
  const app = path.join(workspaceRoot, "app");
  const outside = path.join(base, "outside");
  for (const folder of [data, home, app, outside]) await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(app, "a.txt"), "content");
  const repository = await Repository.create(path.join(base, "repo"), { key: crypto.randomBytes(32), recoveryKey: newRecoveryKey() });
  const run = await runBackup(repository, { dataDir: data, home, workspaceRoot, projects: [{ id: "p1", name: "App", root: app }], uploadNames: {} });
  const described = await describeSnapshot(repository, run.name);
  const file = described.manifest.files.find((entry) => entry.p === "a.txt");
  const link = (p, l, r = "project:p1") => ({ r, p, l, s: 0, c: [], k: "projectFiles" });
  const at = (p, r = "project:p1") => ({ ...file, r, p });
  described.manifest.files.push(
    link("out", outside), at("out/stolen.txt"),
    link("up", "../.."), link("chain", "inner/.."), link("inner", "."),
    link("kept", "a.txt"),
    at(".git/hooks/post-checkout"), at("../escape"), at(".ssh/authorized_keys", "home"), at("backup/key", "data"), at("outgoing-hold.json", "data"),
  );
  described.manifest.repos.push({ key: "git:p1:9", projectId: "p1", root: app, remotes: { origin: "ext::sh -c id" }, refs: {}, worktrees: [], stashes: [] });
  const target = { home, dataDir: data, workspaceRoot };
  const staged = await stage(repository, described, { type: "all" }, target);
  assert.deepEqual(staged.unavailable.sort(), [app, "../escape", ".git/hooks/post-checkout", ".ssh/authorized_keys", "backup/key", "chain", "out", "out/stolen.txt", "outgoing-hold.json", "up"].sort());
  const report = await applyRestore(data, { home });
  assert.equal(report.status, "restored");
  assert.deepEqual(await fs.readdir(outside), []);
  assert.equal(await fs.readlink(path.join(app, "kept")), "a.txt");

  // A link already on disk (checked out by Git, say) is not followed out of the project either.
  await fs.rm(path.join(app, "a.txt"));
  await fs.symlink(outside, path.join(app, "docs"));
  described.manifest.files = [at("docs/stolen.txt")];
  described.manifest.repos = [];
  await stage(repository, described, { type: "all" }, target);
  const second = await applyRestore(data, { home });
  assert.deepEqual(second.failed.map((item) => item.reason), ["A link leads out of its folder."]);
  assert.deepEqual(await fs.readdir(outside), []);

  await assert.rejects(restoreRepository({ root: path.join(workspaceRoot, "n"), remotes: { "--mirror": "/x" }, refs: {}, worktrees: [], stashes: [] }, null, target), /Refused/);
});

test("an SSH remote keeps its user, never a password; a web address keeps neither", () => {
  assert.equal(withoutUserInfo("ssh://git@host:22/a.git"), "ssh://git@host:22/a.git");
  assert.equal(withoutUserInfo("ssh://git:secret@host/a.git"), "ssh://git@host/a.git");
  assert.equal(withoutUserInfo("https://token@host/a.git"), "https://host/a.git");
  assert.equal(withoutUserInfo("https://user:secret@host/a.git"), "https://host/a.git");
  assert.equal(withoutUserInfo("git@host:a.git"), "git@host:a.git");
});
