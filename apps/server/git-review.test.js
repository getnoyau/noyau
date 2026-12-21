// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { commitAll, conventionOf, diffSource, draftCommit, git, heuristicMessage, listCommits, listTurns, readWorkspaceFile, repoState, repoTop, snapshotTurn, stripAgentCredits, writeWorkspaceFile } from "./git-review.js";
import { prDraft } from "./git-routes.js";
import { withGitScope } from "./agent-changes.js";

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

test("per-turn diff: each turn shows only its own changes, untracked files included", async () => {
  const dir = await repo();
  const first = await snapshotTurn(dir, "agent-1", "Change a");
  await fs.writeFile(path.join(dir, "a.txt"), "un\nDEUX\n");
  await new Promise((resolve) => setTimeout(resolve, 5));
  await snapshotTurn(dir, "agent-1", "Ajoute b");
  await fs.writeFile(path.join(dir, "b.txt"), "neuf\n");
  await fs.mkdir(path.join(dir, "ignored"));
  await fs.writeFile(path.join(dir, "ignored", "x.txt"), "x\n");
  const turns = await listTurns(dir, "agent-1");
  assert.equal(turns.length, 2);
  assert.equal(turns[0].prompt, "Change a");
  const one = await diffSource(dir, { source: "turn", ref: first.id, sessionId: "agent-1" });
  assert.deepEqual(one.files.map((file) => file.path), ["a.txt"]);
  assert.match(one.files[0].patch, /^\+DEUX$/m);
  const last = await diffSource(dir, { source: "turn", sessionId: "agent-1" });
  assert.equal(last.turn.last, true);
  assert.deepEqual(last.files.map((file) => [file.path, file.status]), [["b.txt", "added"]]);
  const all = await diffSource(dir, { source: "turn", ref: "all", sessionId: "agent-1" });
  assert.deepEqual(all.files.map((file) => file.path), ["a.txt", "b.txt"]);
  assert.equal(all.turn.all, true);
  // The snapshot does not touch the real index.
  assert.equal(await sh(dir, "diff", "--cached", "--name-only"), "");
  // Another thread: no turn.
  assert.deepEqual((await diffSource(dir, { source: "turn", sessionId: "agent-2" })).files, []);
});

test("per-turn diff: files brought in by a merge are excluded", async () => {
  const dir = await repo();
  await sh(dir, "checkout", "-qb", "agent/x");
  await sh(dir, "checkout", "-q", "main");
  await fs.writeFile(path.join(dir, "upstream.txt"), "de main\n");
  await sh(dir, "add", ".");
  await sh(dir, "commit", "-qm", "main work");
  await sh(dir, "checkout", "-q", "agent/x");
  await snapshotTurn(dir, "s", "travail");
  await fs.writeFile(path.join(dir, "mine.txt"), "à moi\n");
  await sh(dir, "add", ".");
  await sh(dir, "commit", "-qm", "mine");
  await sh(dir, "merge", "-q", "--no-edit", "main");
  const diff = await diffSource(dir, { source: "turn", sessionId: "s" });
  assert.deepEqual(diff.files.map((file) => file.path), ["mine.txt"]);
  assert.deepEqual(diff.excluded, ["upstream.txt"]);
});

test("sources: uncommitted, branch vs base, commit; whitespace option", async () => {
  const dir = await repo();
  await sh(dir, "checkout", "-qb", "agent/y");
  await fs.writeFile(path.join(dir, "c.txt"), "c\n");
  await sh(dir, "add", ".");
  await sh(dir, "commit", "-qm", "add c");
  await fs.writeFile(path.join(dir, "a.txt"), "un  \ndeux\n");
  await fs.writeFile(path.join(dir, "u.txt"), "u\n");
  await sh(dir, "remote", "add", "origin", "https://user:ghp_secret@example.com/org/app.git");
  const state = await repoState(dir);
  assert.equal(state.remote, "https://example.com/org/app.git");
  assert.equal(state.base, "main");
  assert.equal(state.onBase, false);
  assert.equal(state.dirty, 2);
  const uncommitted = await diffSource(dir, { source: "uncommitted" });
  assert.deepEqual(uncommitted.files.map((file) => file.path).sort(), ["a.txt", "u.txt"]);
  const noWs = await diffSource(dir, { source: "uncommitted", whitespace: true });
  assert.deepEqual(noWs.files.map((file) => file.path), ["u.txt"]);
  const base = await diffSource(dir, { source: "base" });
  assert.deepEqual(base.files.map((file) => file.path).sort(), ["a.txt", "c.txt", "u.txt"]);
  const { commits } = await listCommits(dir);
  assert.equal(commits[0].subject, "add c");
  assert.equal(commits[0].added, 1);
  const one = await diffSource(dir, { source: "commit", ref: commits[0].short });
  assert.equal(one.commit.subject, "add c");
  assert.deepEqual(one.files.map((file) => file.path), ["c.txt"]);
  await assert.rejects(diffSource(dir, { source: "commit", ref: "zz;rm" }), /Invalid/);
});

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

test("commit draft: repo conventions, then commit without agent credit", async () => {
  const dir = await repo();
  await fs.mkdir(path.join(dir, "docs"));
  await fs.writeFile(path.join(dir, "docs", "guide.md"), "# Guide\n");
  const draft = await draftCommit(dir, { llm: { chat: async () => { throw new Error("absent"); } } });
  assert.equal(draft.source, "heuristic");
  assert.match(draft.subject, /^docs: /);
  const ai = await draftCommit(dir, { llm: { chat: async () => "docs: add user guide\n\n- explains setup" } });
  assert.equal(ai.source, "ai");
  assert.equal(ai.subject, "docs: add user guide");
  const done = await commitAll(dir, { subject: ai.subject, body: "- explains setup\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>\nCo-Authored-By: Alice <a@b.c>" });
  assert.ok(done.commit);
  const message = await sh(dir, "log", "-1", "--format=%B");
  assert.doesNotMatch(message, /Claude/);
  assert.match(message, /Alice/);
  await assert.rejects(commitAll(dir, { subject: "x" }), /Nothing to commit/);
});

test("conventions, heuristic message, credit removal", () => {
  assert.equal(conventionOf(["feat(ui): a", "fix: b", "chore: c"]).conventional, true);
  assert.equal(conventionOf(["Add thing", "Fix stuff"]).conventional, false);
  assert.equal(heuristicMessage([{ path: "src/x.js", status: "modified" }], { conventional: false }), "Update x.js");
  assert.equal(stripAgentCredits("Body\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\nCo-Authored-By: Codex <noreply@openai.com>"), "Body");
});

test("PR draft from the branch commits", async () => {
  const dir = await repo();
  await sh(dir, "checkout", "-qb", "agent/z");
  for (const name of ["one", "two"]) {
    await fs.writeFile(path.join(dir, `${name}.txt`), name);
    await sh(dir, "add", ".");
    await sh(dir, "commit", "-qm", `feat: ${name}`);
  }
  const draft = await prDraft(dir);
  assert.equal(draft.title, "feat: one");
  assert.match(draft.body, /- feat: one\n- feat: two/);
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

test("an enclosing repo is trusted only without core.worktree", async (t) => {
  const dir = await repo();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sub = path.join(dir, "sub");
  await fs.mkdir(sub);
  assert.equal(await repoTop(sub), await fs.realpath(dir));
  await sh(dir, "config", "core.worktree", dir);
  assert.equal(await repoTop(sub), null);
  assert.equal(await repoTop(dir), dir);
});

test("viewer neither reads nor writes through a symlinked folder", async (t) => {
  const dir = await repo();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const victim = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-git-victim-"));
  t.after(() => fs.rm(victim, { recursive: true, force: true }));
  await fs.writeFile(path.join(victim, "secret.txt"), "SECRET\n");
  await fs.symlink(victim, path.join(dir, "d"));
  await assert.rejects(readWorkspaceFile(dir, "d/secret.txt"), /outside repository/);
  await assert.rejects(writeWorkspaceFile(dir, "d/secret.txt", "x"), /outside repository/);
  assert.equal(await fs.readFile(path.join(victim, "secret.txt"), "utf8"), "SECRET\n");
});

test("git pins the checked toplevel with --work-tree", async () => {
  const calls = [];
  await git("/repo", ["status"], { run: async (_bin, args) => { calls.push(args); return { stdout: "" }; } });
  assert.deepEqual(calls[0], ["-C", "/repo", "--work-tree", "/repo", "status"]);
});

test("member scope: git show never reads a host repository named by a .git file", async (t) => {
  const host = await repo();
  const agent = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-git-review-agent-"));
  t.after(() => Promise.all([host, agent].map((dir) => fs.rm(dir, { recursive: true, force: true }))));
  await fs.writeFile(path.join(agent, ".git"), `gitdir: ${path.join(host, ".git")}\n`);
  await assert.rejects(withGitScope([agent], () => readWorkspaceFile(agent, "a.txt", { ref: "HEAD" })), /not present in this revision/);
  assert.equal(await withGitScope([agent], () => repoTop(agent)), null);
  assert.equal(await withGitScope([host], () => repoTop(host)), host);
  assert.equal(typeof (await withGitScope([host], () => readWorkspaceFile(host, "a.txt", { ref: "HEAD" }))).content, "string");
});

test("turn snapshots leave untracked mobile build output out of the repository's objects", async () => {
  const dir = await repo();
  const write = async (name, text) => { await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true }); await fs.writeFile(path.join(dir, name), text); };
  await write("apps/mobile/android/app/build/tracked.txt", "one\n");
  await sh(dir, "add", "-f", ".");
  await sh(dir, "commit", "-qm", "tracked output");
  await write("apps/mobile/android/app/build/tracked.txt", "two\n");
  await write("apps/mobile/android/app/build/generated/values.xml", "key\n");
  await write("android/app/build/values.xml", "key\n");
  await write("android/.gradle/cache.bin", "key\n");
  await write("src/build/index.js", "kept\n");
  const { tree } = await snapshotTurn(dir, "agent-1", "Build");
  const names = (await sh(dir, "ls-tree", "-r", "--name-only", tree)).split("\n");
  assert.deepEqual(names.filter((name) => /values\.xml|\.gradle/.test(name)), []);
  assert.ok(names.includes("src/build/index.js"));
  assert.equal((await sh(dir, "show", `${tree}:apps/mobile/android/app/build/tracked.txt`)).trim(), "two", "a file the project tracks is still followed");
});
