// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { newRecoveryKey, parseRecoveryKey } from "./format.js";
import { Repository } from "./repository.js";
import { prune, retained, runBackup } from "./run.js";
import { applyRestore } from "./apply.js";
import { describeSnapshot, preview, stage } from "./restore.js";

const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=Dev", "-c", "user.email=dev@example.com", ...args], { encoding: "utf8" }).trim();
const write = async (root, relative, content) => {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
};
const read = (root, relative) => fs.readFile(path.join(root, relative), "utf8");
const exists = (file) => fs.lstat(file).then(() => true, () => false);
const slug = (value) => value.replace(/[^a-zA-Z0-9]/g, "-");
const SECRET = "made-up-secret-value-0123456789";
const CONVERSATION = "aaaaaaaa-1111-2222-3333-444444444444";

/** A made-up Linux install: /…/home/alice with Noyau data, engine folders and a project with unpushed work. */
async function fixture(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const home = path.join(base, "home", "alice");
  const data = path.join(home, ".noyau", "data");
  const workspace = path.join(home, "projects");
  const app = path.join(workspace, "app");
  const notes = path.join(workspace, "notes");
  const remote = path.join(base, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, app]);
  await write(app, "readme.md", "first\n");
  await write(app, ".gitignore", ".env\n");
  git(app, "add", "-A"); git(app, "commit", "-qm", "first"); git(app, "push", "-q", "origin", "HEAD:main");
  await write(app, "local.txt", "committed, never pushed\n");
  git(app, "add", "-A"); git(app, "commit", "-qm", "local only");
  await write(app, "readme.md", "first\nstill being edited\n");
  await write(app, "untracked.txt", "new file\n");
  await write(app, ".env", `API=${SECRET}\n`);
  await write(notes, "plan.md", "a folder without Git\n");

  const sessionId = "noyau-agent-abc-1";
  const transcript = path.join(home, ".claude", "projects", slug(app), `${CONVERSATION}.jsonl`);
  await write(home, path.relative(home, transcript), `${JSON.stringify({ type: "user", cwd: app, text: `look at ${app}` })}\n`);
  await write(data, "projects.json", JSON.stringify({ p1: { name: "App", rootPath: app }, p2: { name: "Notes", rootPath: notes } }));
  await write(data, "sessions.json", JSON.stringify({ [sessionId]: { name: "Builder", projectId: "p1", cwd: app, assistant: "claude", threadId: CONVERSATION, transcriptPath: transcript, autonomy: { enabled: true, paused: false } } }));
  await write(data, "automations.json", JSON.stringify({ a1: { enabled: true, prompt: "post something" } }));
  await write(data, "profiles.json", JSON.stringify({ u1: { name: "Alice", passwordHash: SECRET } }));
  await write(data, "access-token", SECRET);
  await write(data, "vault/v1.json", SECRET);
  await write(data, "something-new/state.bin", SECRET);
  await write(data, `uploads/profiles/u1/${sessionId}-abc-aaaaaa.png`, "picture");
  await write(data, `uploads/profiles/u1/${sessionId}-abc-bbbbbb.json`, SECRET);
  await write(data, `uploads/profiles/u1/${sessionId}-abc-cccccc.txt`, SECRET);
  await write(data, "project-files/p1/brief.pdf", "a shared file");
  await write(data, "thumb-cache/x", "rebuilt");
  await write(data, "backup/key", SECRET);
  await write(home, ".claude/.credentials.json", SECRET);
  await write(home, ".claude.json", JSON.stringify({ projects: { [app]: { hasTrustDialogAccepted: true } } }));
  await write(home, ".codex/config.toml", `model = "m"\n[projects."${app}"]\ntrust_level = "trusted"\n`);
  await write(home, ".codex/sessions/2026/12/27/rollout-x.jsonl", `${JSON.stringify({ type: "session_meta", payload: { cwd: app } })}\n${JSON.stringify({ type: "turn_context", payload: { cwd: app } })}\n`);
  const projects = [{ id: "p1", name: "App", root: app }, { id: "p2", name: "Notes", root: notes }];
  const uploadNames = { [`${sessionId}-abc-cccccc.txt`]: "server password.txt" };
  return { base, home, data, workspace, app, notes, remote, sessionId, projects, uploadNames, repo: path.join(base, "disk", "repo") };
}

async function encryptedRepository(root) {
  const key = crypto.randomBytes(32);
  const recoveryKey = newRecoveryKey();
  return { repository: await Repository.create(root, { key, recoveryKey }), key, recoveryKey };
}
const backUp = (f, repository, extra = {}) => runBackup(repository, { dataDir: f.data, home: f.home, workspaceRoot: f.workspace, projects: f.projects, uploadNames: f.uploadNames, ...extra });
const otherMachine = (f) => {
  const home = path.join(f.base, "Users", "bob");
  return { home, dataDir: path.join(home, ".noyau", "data"), workspaceRoot: path.join(home, "code") };
};

async function everyBytes(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const bytes = await fs.readFile(path.join(entry.parentPath, entry.name));
    out.push(bytes);
  }
  return out;
}

test("a recovery key is read back however it is typed, and a typo is caught", () => {
  const key = newRecoveryKey();
  assert.match(key, /^([0-9A-Z]{4}-){8}[0-9A-Z]{4}$/);
  assert.deepEqual(parseRecoveryKey(key.toLowerCase().replaceAll("-", " ")), parseRecoveryKey(key));
  const typo = `${key.slice(0, 2)}${key[2] === "7" ? "8" : "7"}${key.slice(3)}`;
  assert.throws(() => parseRecoveryKey(typo), { code: "wrong-key" });
});

test("a backup restores on an empty machine with another user name, item by item", async (t) => {
  const f = await fixture(t);
  const { repository, recoveryKey } = await encryptedRepository(f.repo);
  const run = await backUp(f, repository);
  assert.equal(run.manifest.status, "complete");
  assert.ok(!run.manifest.files.some((entry) => entry.p.startsWith("backup/") || entry.p.startsWith("thumb-cache")), "neither its own key nor caches");
  assert.equal(run.manifest.excluded.find((item) => item.reason === "secretName")?.name, "server password.txt");

  const target = otherMachine(f);
  await fs.mkdir(target.dataDir, { recursive: true });
  const opened = await Repository.open(f.repo, { recoveryKey });
  const described = await describeSnapshot(opened, run.name);
  const seen = await preview(opened, described, { type: "all" }, target);
  assert.equal(seen.replaced, 0);
  assert.ok(seen.added > 8);
  assert.equal(await exists(path.join(target.dataDir, "projects.json")), false, "a preview writes nothing");

  await stage(opened, described, { type: "all" }, target, { signIns: true });
  const report = await applyRestore(target.dataDir, { home: target.home });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.unavailable, []);

  const app = path.join(target.workspaceRoot, "app");
  assert.equal((JSON.parse(await read(target.dataDir, "projects.json"))).p1.rootPath, app);
  const session = JSON.parse(await read(target.dataDir, "sessions.json"))[f.sessionId];
  assert.equal(session.cwd, app);
  assert.ok(session.hibernatedAt, "the agent comes back asleep");
  assert.equal(session.autonomy.paused, true);
  assert.equal(JSON.parse(await read(target.dataDir, "automations.json")).a1.enabled, false);
  const transcript = path.join(target.home, ".claude", "projects", slug(app), `${CONVERSATION}.jsonl`);
  assert.equal(session.transcriptPath, transcript);
  const line = JSON.parse((await fs.readFile(transcript, "utf8")).trim());
  assert.equal(line.cwd, app);
  assert.equal(line.text, `look at ${f.app}`, "message text is left as written");
  for (const line2 of (await read(target.home, ".codex/sessions/2026/12/27/rollout-x.jsonl")).trim().split("\n")) assert.equal(JSON.parse(line2).payload.cwd, app, "Codex asks which folder to use when a turn still names the old one");
  for (const relative of ["access-token", "vault/v1.json", "something-new/state.bin", "project-files/p1/brief.pdf", `uploads/profiles/u1/${f.sessionId}-abc-aaaaaa.png`, `uploads/profiles/u1/${f.sessionId}-abc-bbbbbb.json`]) {
    assert.equal(await read(target.dataDir, relative), await read(f.data, relative), relative);
  }
  assert.equal(await read(target.home, ".claude/.credentials.json"), SECRET);
  // The folders the person trusted stay trusted under their new path.
  assert.deepEqual(Object.keys(JSON.parse(await read(target.home, ".claude.json")).projects), [app]);
  assert.equal(await read(target.home, ".codex/config.toml"), `model = "m"\n[projects."${app}"]\ntrust_level = "trusted"\n`);
  assert.equal(await read(path.join(target.workspaceRoot, "notes"), "plan.md"), "a folder without Git\n");
  // The repository: cloned from its remote, with the commit that was never pushed and the work in progress.
  assert.equal(await read(app, "local.txt"), "committed, never pushed\n");
  assert.equal(await read(app, "readme.md"), "first\nstill being edited\n");
  assert.equal(await read(app, "untracked.txt"), "new file\n");
  assert.equal(await read(app, ".env"), `API=${SECRET}\n`);
  assert.equal(git(app, "rev-parse", "HEAD"), git(f.app, "rev-parse", "HEAD"));
  assert.equal(git(f.app, "status", "--porcelain").split("\n").length, 2, "the original work is untouched");
  assert.equal(git(f.app, "for-each-ref", "refs/noyau"), "");
});

test("a second run only writes what changed, and restoring sets today's files aside", async (t) => {
  const f = await fixture(t);
  const { repository, key } = await encryptedRepository(f.repo);
  const first = await backUp(f, repository);
  const reopened = await Repository.open(f.repo, { key });
  const second = await backUp(f, reopened, { previous: first.manifest });
  assert.ok(second.summary.written < 2000, `wrote ${second.summary.written} bytes for unchanged data`);

  const same = await preview(reopened, await describeSnapshot(reopened, second.name), { type: "all" }, { home: f.home, dataDir: f.data, workspaceRoot: f.workspace });
  assert.deepEqual([same.added, same.replaced], [0, 0]);
  await write(f.data, "projects.json", "{}");
  const target = { home: f.home, dataDir: f.data, workspaceRoot: f.workspace };
  const described = await describeSnapshot(reopened, second.name);
  await stage(reopened, described, { type: "project", id: "p1" }, target);
  const report = await applyRestore(f.data, { home: f.home });
  assert.deepEqual(report.failed, []);
  assert.deepEqual(Object.keys(JSON.parse(await read(f.data, "projects.json"))), ["p1"]);
  assert.equal(await read(report.setAside, "data/projects.json"), "{}");
});

test("an unreadable chosen file makes the backup incomplete, by name", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root reads everything");
  const f = await fixture(t);
  const file = path.join(f.data, "project-files", "p1", "brief.pdf");
  await fs.chmod(file, 0);
  const { repository } = await encryptedRepository(f.repo);
  const run = await backUp(f, repository);
  assert.equal(run.manifest.status, "incomplete");
  assert.deepEqual(run.manifest.failed.map((item) => item.p), ["project-files/p1/brief.pdf"]);
});

test("a wrong key is refused", async (t) => {
  const f = await fixture(t);
  const { repository } = await encryptedRepository(f.repo);
  await backUp(f, repository);
  await assert.rejects(Repository.open(f.repo, { recoveryKey: newRecoveryKey() }), { code: "wrong-key" });
  await assert.rejects(Repository.open(f.repo, { key: crypto.randomBytes(32) }), { code: "damaged" });
  await assert.rejects(Repository.open(f.repo), { code: "needs-key" });
});

test("an interrupted run leaves the previous backup usable", async (t) => {
  const f = await fixture(t);
  const { repository, key } = await encryptedRepository(f.repo);
  const first = await backUp(f, repository);
  await write(f.data, "project-files/p1/big.bin", crypto.randomBytes(200_000));
  await assert.rejects(backUp(f, await Repository.open(f.repo, { key }), { previous: first.manifest, onProgress: (done, total) => { if (done === total - 2) throw new Error("power cut"); } }), /power cut/);
  const after = await Repository.open(f.repo, { key });
  assert.deepEqual(await after.listSnapshots(), [first.name]);
  assert.deepEqual(await after.check({ all: true }), []);
});

test("a repository carried over without bundling still has its ignored .env files read again", async (t) => {
  const f = await fixture(t);
  const { repository, key } = await encryptedRepository(f.repo);
  const first = await backUp(f, repository);
  // Ignored by Git: nothing it can see has moved.
  await write(f.app, ".env", "API=changed-since-the-first-copy\n");
  const second = await backUp(f, repository, { previous: first.manifest, unchanged: new Set([f.app]) });
  assert.equal(second.manifest.status, "complete");
  const third = await backUp(f, repository, { previous: second.manifest, unchanged: new Set([f.app]) });

  const opened = await Repository.open(f.repo, { key });
  const target = otherMachine(f);
  await fs.mkdir(target.dataDir, { recursive: true });
  await stage(opened, await describeSnapshot(opened, third.name), { type: "all" }, target);
  assert.deepEqual((await applyRestore(target.dataDir, { home: target.home })).failed, []);
  assert.equal(await read(path.join(target.workspaceRoot, "app"), ".env"), "API=changed-since-the-first-copy\n");
});

test("a carried repository lists its .env files as needing encryption when secrets are left out, once each", async (t) => {
  const f = await fixture(t);
  const { repository } = await encryptedRepository(f.repo);
  const choice = { option: "custom", custom: { secrets: false } };
  const envs = (run) => run.manifest.excluded.filter((item) => item.p.startsWith(f.app) && item.reason === "needsEncryption").map((item) => path.relative(f.app, item.p)).sort();
  const first = await backUp(f, repository, { choice });
  assert.deepEqual(envs(first), [".env"]);
  await write(f.app, "sub/.env", "B=1\n");
  const second = await backUp(f, repository, { choice, previous: first.manifest, unchanged: new Set([f.app]) });
  assert.deepEqual(envs(second), [".env", "sub/.env"]);
  await fs.rm(path.join(f.app, "sub/.env"));
  const third = await backUp(f, repository, { choice, previous: second.manifest, unchanged: new Set([f.app]) });
  assert.deepEqual(envs(third), [".env"], "a file that is gone is not listed for ever");
  assert.equal(third.manifest.files.some((entry) => entry.r.startsWith("repo:")), false);
});

test("a .env that is a link is never followed, and is listed instead of dropped", async (t) => {
  if (process.platform === "win32") return t.skip("links need a privilege there");
  const f = await fixture(t);
  const { repository } = await encryptedRepository(f.repo);
  await write(f.base, "elsewhere/shared.env", "LINKED=never-copied-through-a-link\n");
  await fs.rm(path.join(f.app, ".env"));
  await fs.symlink(path.join(f.base, "elsewhere", "shared.env"), path.join(f.app, ".env"));
  const listed = (run) => run.manifest.excluded.filter((item) => item.p === path.join(f.app, ".env")).map((item) => item.reason);
  const first = await backUp(f, repository);
  const carried = await backUp(f, repository, { previous: first.manifest, unchanged: new Set([f.app]) });
  const clear = await backUp(f, repository, { choice: { option: "custom", custom: { secrets: false } } });
  for (const run of [first, carried, clear]) {
    assert.deepEqual(listed(run), ["envLink"]);
    assert.equal(run.manifest.status, "complete");
    assert.equal(run.manifest.files.some((entry) => entry.r.startsWith("repo:")), false);
    for (const entry of run.manifest.files) for (const id of entry.c) assert.equal((await repository.read(id, Boolean(entry.b))).includes("never-copied-through-a-link"), false);
  }
});

test("an unencrypted backup holds none of Noyau's secrets", async (t) => {
  const f = await fixture(t);
  const repository = await Repository.create(f.repo);
  const run = await backUp(f, repository);
  assert.ok(run.manifest.excluded.some((item) => item.p === "access-token" && item.reason === "needsEncryption"));
  assert.ok(run.manifest.excluded.some((item) => item.p === "something-new/state.bin"), "what the catalogue does not know stays out");
  // Every stored blob, decompressed, and every raw file of the destination.
  const stored = (await everyBytes(f.repo)).map((bytes) => bytes.toString("latin1"));
  for (const entry of run.manifest.files) for (const id of entry.c) stored.push((await repository.read(id, Boolean(entry.b))).toString("latin1"));
  stored.push(JSON.stringify(run.manifest));
  assert.equal(stored.some((text) => text.includes(SECRET)), false);
  const profiles = run.manifest.files.find((entry) => entry.p === "profiles.json");
  assert.deepEqual(JSON.parse((await repository.read(profiles.c[0])).toString()), { u1: { name: "Alice" } });
});

test("a deleted attachment stays 30 days, a sensitive one leaves at once", async (t) => {
  const f = await fixture(t);
  const { repository } = await encryptedRepository(f.repo);
  const first = await backUp(f, repository);
  const [picture, sensitive] = ["aaaaaa.png", "bbbbbb.json"].map((end) => path.join("uploads/profiles/u1", `${f.sessionId}-abc-${end}`));
  const idOf = (manifest, relative) => manifest.files.find((entry) => entry.p === relative)?.c[0];
  const [pictureId, sensitiveId] = [idOf(first.manifest, picture), idOf(first.manifest, sensitive)];
  await fs.rm(path.join(f.data, picture));
  await fs.rm(path.join(f.data, sensitive));
  const second = await backUp(f, repository, { previous: first.manifest });
  assert.ok(second.manifest.files.find((entry) => entry.p === picture).d);
  assert.equal(idOf(second.manifest, sensitive), undefined);
  assert.equal(await repository.read(sensitiveId, true), null, "gone from the older snapshot too");
  assert.equal((await repository.read(pictureId, true)).toString(), "picture");
  const later = await backUp(f, repository, { previous: second.manifest, now: () => new Date(Date.now() + 31 * 86_400_000) });
  assert.equal(idOf(later.manifest, picture), undefined);
  assert.equal(await repository.read(pictureId, true), null);
});

test("losing most of a category is reported and removes nothing", async (t) => {
  const f = await fixture(t);
  for (let index = 0; index < 20; index += 1) await write(f.data, `uploads/profiles/u1/${f.sessionId}-m-${index}.png`, `picture ${index}`);
  const { repository } = await encryptedRepository(f.repo);
  const first = await backUp(f, repository);
  await fs.rm(path.join(f.data, "uploads"), { recursive: true });
  const second = await backUp(f, repository, { previous: first.manifest });
  assert.deepEqual(second.drops.map((drop) => drop.category), ["attachments"]);
  const later = await backUp(f, repository, { previous: second.manifest, suspended: true, now: () => new Date(Date.now() + 40 * 86_400_000) });
  for (const entry of later.manifest.files.filter((item) => item.b)) assert.ok(await repository.read(entry.c[0], true), entry.p);
  assert.ok(later.manifest.files.filter((item) => item.b).length >= 22);
});

test("retention keeps the newest complete backup, and pruning leaves the others readable", async (t) => {
  const day = 86_400_000, now = new Date("2026-12-27T12:00:00Z");
  const all = Array.from({ length: 200 }, (_, index) => ({ name: `s${index}`, createdAt: new Date(now.getTime() - index * day).toISOString(), status: index === 100 ? "complete" : "incomplete" }));
  const keep = retained(all, now);
  assert.ok(keep.has("s0") && keep.has("s13") && keep.has("s100"));
  assert.ok(keep.size < 35, String(keep.size));

  const f = await fixture(t);
  const { repository, key } = await encryptedRepository(f.repo);
  const old = await backUp(f, repository, { now: () => new Date(Date.now() - 400 * day) });
  await write(f.data, "projects.json", JSON.stringify({ p1: { name: "Renamed", rootPath: f.app } }));
  for (let index = 0; index < 7; index += 1) await backUp(f, repository, { previous: old.manifest, now: () => new Date(Date.now() - (200 - index * 33) * day) });
  const pruned = await prune(repository, { rules: { allDays: 2, daily: 2, weekly: 2, monthly: 2 } });
  assert.ok(pruned.removed >= 1);
  assert.deepEqual(await (await Repository.open(f.repo, { key })).check({ all: true }), []);
});

test("one Claude conversation brings its transcript back from the id Noyau resumes it with", async (t) => {
  const f = await fixture(t);
  await write(f.data, "sessions.json", JSON.stringify({ [f.sessionId]: { name: "Builder", projectId: "p1", cwd: f.app, assistant: "claude", agentSessionId: CONVERSATION } }));
  const { repository } = await encryptedRepository(f.repo);
  const run = await backUp(f, repository);
  const target = otherMachine(f);
  await fs.mkdir(target.dataDir, { recursive: true });
  await stage(repository, await describeSnapshot(repository, run.name), { type: "conversation", id: f.sessionId }, target);
  await applyRestore(target.dataDir, { home: target.home });
  assert.ok(await exists(path.join(target.home, ".claude", "projects", slug(path.join(target.workspaceRoot, "app")), `${CONVERSATION}.jsonl`)));
});
