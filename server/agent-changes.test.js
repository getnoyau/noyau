// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { discardChanges, inspectChanges, mergeChanges, parseNumstat, restoreDiscard, restoreRewind, rewindTo, splitPatch, undoState, withGitScope } from "./agent-changes.js";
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

test("branche d'agent: commits, diff, fichier non suivi, puis fusion dans main", async () => {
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
  await assert.rejects(mergeChanges(tree.path), /non commitées/);
  await fs.rm(path.join(tree.path, "neuf.txt"));
  const result = await mergeChanges(tree.path);
  assert.equal(result.merged, true);
  assert.equal(result.pushed, false);
  assert.equal(await fs.readFile(path.join(main, "a.txt"), "utf8"), "un\nDEUX\n");
  info = await inspectChanges(tree.path);
  assert.equal(info.files.length, 0);
});

test("conflit: fusion annulée, dossier principal intact", async () => {
  const { main } = await repo();
  const tree = await createAgentWorktree(main, "Conflit");
  await fs.writeFile(path.join(tree.path, "a.txt"), "agent\n");
  await git(tree.path, "commit", "-qam", "agent");
  await fs.writeFile(path.join(main, "a.txt"), "humain\n");
  await git(main, "commit", "-qam", "humain");
  await assert.rejects(mergeChanges(tree.path), /Conflit avec main/);
  assert.equal(await git(main, "status", "--porcelain"), "");
  assert.equal(await fs.readFile(path.join(main, "a.txt"), "utf8"), "humain\n");
});

test("agent sur main: seules les modifications non commitées sont montrées", async () => {
  const { main } = await repo();
  await fs.appendFile(path.join(main, "a.txt"), "trois\n");
  const info = await inspectChanges(main);
  assert.equal(info.onBranch, false);
  assert.equal(info.files[0].added, 1);
  await assert.rejects(mergeChanges(main), /rien à fusionner/);
});

test("parse numstat et patch", () => {
  assert.deepEqual(parseNumstat("1\t2\tsrc/{a.js => b.js}\n-\t-\timg.png"), [{ path: "src/b.js", added: 1, removed: 2 }, { path: "img.png", added: null, removed: null }]);
  const files = splitPatch("diff --git a/x b/x\n+1\ndiff --git a/y b/y\n-2\n");
  assert.deepEqual([...files.keys()], ["x", "y"]);
});

test("retour arrière: annuler non commité puis rétablir, revenir à un commit puis annuler", async () => {
  const { main } = await repo();
  const tree = await createAgentWorktree(main, "Retour");
  const first = await git(tree.path, "rev-parse", "HEAD");
  await fs.writeFile(path.join(tree.path, "a.txt"), "v1\n");
  await git(tree.path, "commit", "-qam", "v1");
  const v1 = await git(tree.path, "rev-parse", "HEAD");
  await fs.writeFile(path.join(tree.path, "a.txt"), "v2\n");
  await git(tree.path, "commit", "-qam", "v2");
  await fs.writeFile(path.join(tree.path, "brouillon.txt"), "x\n");
  await assert.rejects(rewindTo(tree.path, v1), /pas commitées/);
  await discardChanges(tree.path);
  assert.equal(await git(tree.path, "status", "--porcelain"), "");
  assert.equal((await undoState(tree.path)).discard, true);
  await restoreDiscard(tree.path);
  assert.equal(await fs.readFile(path.join(tree.path, "brouillon.txt"), "utf8"), "x\n");
  await discardChanges(tree.path);
  const result = await rewindTo(tree.path, v1.slice(0, 7));
  assert.equal(result.removed, 1);
  assert.equal(await fs.readFile(path.join(tree.path, "a.txt"), "utf8"), "v1\n");
  await assert.rejects(rewindTo(tree.path, "zzzz"), /invalide/);
  assert.equal((await undoState(tree.path)).rewind, true);
  await restoreRewind(tree.path);
  assert.equal(await fs.readFile(path.join(tree.path, "a.txt"), "utf8"), "v2\n");
  assert.equal((await undoState(tree.path)).rewind, false);
  assert.ok(first);
});

test("cache des changements: recalcule seulement si l'empreinte change", async () => {
  const { ChangesCache } = await import("./agent-changes.js");
  let print = "a"; let computed = 0;
  const cache = new ChangesCache({ fingerprint: async () => print });
  const compute = async () => ({ n: ++computed });
  assert.deepEqual(await cache.get("/r", "full", compute), { n: 1 });
  assert.deepEqual(await cache.get("/r", "full", compute), { n: 1 });
  print = "b";
  assert.deepEqual(await cache.get("/r", "full", compute), { n: 2 });
  assert.deepEqual(await cache.get("/r", "summary", compute), { n: 3 });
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
  await assert.rejects(discardChanges(main), /hors du dossier/);
  assert.equal(await fs.readFile(path.join(victim, "secret.txt"), "utf8"), "SECRET\n");
});

test("an untracked symlink is listed but its target is never read", async (t) => {
  const { root, main } = await repo();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "secret.txt"), "SECRET\n");
  await fs.symlink(path.join(root, "secret.txt"), path.join(main, "leak"));
  await fs.writeFile(path.join(main, "plain.txt"), "visible\n");
  const info = await inspectChanges(main);
  const leak = info.files.find((file) => file.path === "leak");
  assert.ok(leak);
  assert.doesNotMatch(leak.patch, /SECRET/);
  assert.match(info.files.find((file) => file.path === "plain.txt").patch, /^\+visible$/m);
});

test("member scope: a .git file naming a host repository is refused, a Noyau worktree of the project still works", async (t) => {
  const { root, main } = await repo();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const agent = path.join(root, "agent");
  await fs.mkdir(agent);
  await fs.writeFile(path.join(agent, ".git"), `gitdir: ${path.join(main, ".git")}\n`);
  assert.equal((await withGitScope([agent], () => inspectChanges(agent))).repo, false);
  await assert.rejects(withGitScope([agent], () => discardChanges(agent)), /hors du dossier/);
  const tree = await createAgentWorktree(main, "Membre");
  await fs.writeFile(path.join(tree.path, "a.txt"), "un\nDEUX\n");
  const info = await withGitScope([main, tree.path], () => inspectChanges(tree.path));
  assert.equal(info.repo, true);
  assert.equal(info.files.length, 1);
  assert.equal((await withGitScope([tree.path], () => inspectChanges(tree.path))).repo, false);
  assert.equal((await inspectChanges(tree.path)).repo, true);
});

test("merge refuses a main folder outside the session's project", async (t) => {
  const { root, main } = await repo();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tree = await createAgentWorktree(main, "Fusion");
  await fs.writeFile(path.join(tree.path, "a.txt"), "un\nDEUX\n");
  await git(tree.path, "commit", "-qam", "change a");
  await assert.rejects(mergeChanges(tree.path, { push: false, roots: [tree.path] }), /hors du projet/);
  assert.equal(await git(main, "log", "-1", "--format=%s"), "init");
  const merged = await withGitScope([main, tree.path], () => mergeChanges(tree.path, { push: false, roots: [main, tree.path] }));
  assert.ok(merged.commit);
  assert.equal(await git(main, "show", "HEAD:a.txt"), "un\nDEUX");
});
