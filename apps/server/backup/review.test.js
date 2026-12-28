// SPDX-License-Identifier: AGPL-3.0-only
// What the integrator's review found, one test per way of losing data or leaking a secret.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { captureRepository, scrubJson } from "./capture.js";
import { SECRET_FILE } from "./catalogue.js";
import { newRecoveryKey } from "./format.js";
import { openJournal } from "./journal.js";
import { Repository } from "./repository.js";
import { cancelRestore, journalFile, stagingDir } from "./restore.js";
import { BackupService } from "./service.js";
import { safeEntry, safeRoot } from "./untrusted.js";

async function folder(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-review-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  return base;
}
const write = async (root, relative, content) => {
  await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await fs.writeFile(path.join(root, relative), content);
};

async function service(t, options = {}) {
  const base = await folder(t);
  const dataDir = path.join(base, "data"), disk = path.join(base, "disk"), home = path.join(base, "home");
  for (const dir of [dataDir, disk, home]) await fs.mkdir(dir);
  await write(dataDir, "projects.json", "{}");
  const alerts = [];
  const made = new BackupService({ dataDir, home, notify: (entry) => alerts.push(entry), ...options });
  const prepared = await made.prepare({ destination: disk });
  await made.activate({ confirmation: prepared.recoveryKey.split("-")[prepared.askGroup - 1] });
  return { base, dataDir, disk, service: made, alerts, root: await made.root(disk) };
}

test("a journal line cut by a full disk does not take the lines after it", async (t) => {
  const base = await folder(t);
  const file = path.join(base, "journal"), target = path.join(base, "live", "file"), aside = path.join(base, "aside", "file");
  await write(base, "live/file", "today");
  await write(base, "staged", "restored");
  const first = await openJournal(file);
  await first.begin();
  await first.setAside(target, aside);
  await first.place(target, { from: path.join(base, "staged") });
  await fs.appendFile(file, "{\"t\":\"aside\",\"fro");
  let undos = 0;
  const stopping = await openJournal(file, { step: (label) => { if (label === "before undo" && ++undos === 3) throw new Error("stopped"); } });
  await assert.rejects(stopping.rollback(), /stopped/);
  assert.equal(await fs.readFile(target, "utf8"), "today");
  await (await openJournal(file)).rollback();
  assert.equal(await fs.readFile(target, "utf8"), "today", "the original is still there");
});

test("a plain backup put in place of an encrypted one is neither written nor read", async (t) => {
  const f = await service(t);
  await f.service.run();
  await fs.rm(f.root, { recursive: true });
  await fs.mkdir(f.root, { recursive: true });
  await Repository.create(f.root);
  const status = await f.service.run();
  assert.equal(status.lastError.code, "downgraded");
  assert.deepEqual(await fs.readdir(f.root), ["repo.json"], "nothing was written in clear");
  await assert.rejects(f.service.snapshots(null), { code: "downgraded" });
  await assert.rejects(f.service.snapshots({ destination: f.disk }), { code: "downgraded" });
  await assert.rejects(f.service.prepare({ destination: f.disk }), { code: "downgraded" });
});

test("an unencrypted backup keeps no secret from uncommitted files or settings", async (t) => {
  const base = await folder(t);
  const git = (...args) => execFileSync("git", ["-C", base, "-c", "user.name=Dev", "-c", "user.email=dev@example.com", ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  await write(base, "config/secrets.yml", "committed\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  await write(base, "config/secrets.yml", "made-up-new-password\n");
  await write(base, ".env", "made-up-token\n");
  await write(base, "src/new.js", "kept\n");
  const bundle = path.join(os.tmpdir(), `noyau-review-${crypto.randomUUID()}.bundle`);
  t.after(() => fs.rm(bundle, { force: true }));
  const captured = await captureRepository(base, bundle, { secret: (file) => SECRET_FILE.test(file) });
  const tree = git("ls-tree", "-r", "--name-only", captured.meta.worktrees[0].wip).split("\n").filter(Boolean);
  assert.deepEqual(tree, ["config/secrets.yml", "src/new.js"]);
  assert.equal(git("show", `${captured.meta.worktrees[0].wip}:config/secrets.yml`), "committed\n");
  assert.deepEqual(captured.excluded.map((item) => path.relative(base, item.p)).sort(), [".env", "config/secrets.yml"]);

  const scrubbed = JSON.stringify(scrubJson({
    server: { command: "run", env: { GITHUB_PAT: "made-up-1", OTHER: "made-up-2" }, headers: { "x-api-key": "made-up-3" },
      args: ["--token", "made-up-4", "--api-key=made-up-5", "-H", "Authorization: Bearer made-up-6", "--port", "8080"],
      url: "https://user:made-up-7@example.com/mcp?access_token=made-up-8&page=2" },
    OPENAI_KEY: "made-up-9-0123456789", apiKeyValue: ["sk", "proj", "abcdefghijklmnopqrstuvwxyz"].join("-"), jiraKey: "ABC-1",
    hook: "https://hooks.slack.com/services/T000/B000/made-up-10", other: "https://example.com/api/webhooks/1/made-up-11",
  }));
  assert.doesNotMatch(scrubbed, /made-up|abcdefghij/);
  const written = { text: "Wifi password: tulip42", project_key: "APP", sort_key: "a1" };
  assert.deepEqual(scrubJson(written), written, "what a person wrote and ordinary keys are kept");
  for (const name of ["prod.env", ".dev.vars", "infra/terraform.tfvars", "token.json"]) assert.match(name, SECRET_FILE);
  for (const kept of ["8080", "ABC-1", "https://example.com/mcp"]) assert.ok(scrubbed.includes(kept), kept);
});

// Snapshot names carry the second: runs within the same one are not ordered.
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));

// flush is awaited by a run once it has read what was asked of it: what happens there crosses it for sure.
test("what is asked while a backup runs is not lost at its end", async (t) => {
  let during = async () => {};
  const f = await service(t, { flush: () => during() });
  await write(f.dataDir, "uploads/asked-during-the-run.txt", "private");
  await f.service.run();
  await f.service.saveState({ pruneSuspended: true, drops: [{ category: "core", before: 20, after: 1 }] });
  during = async () => {
    during = async () => {};
    await fs.rm(path.join(f.dataDir, "uploads/asked-during-the-run.txt"));
    await f.service.forget("uploads/asked-during-the-run.txt");
    await f.service.confirmDrops();
  };
  await f.service.run();
  const state = await f.service.state();
  assert.deepEqual(state.forget, ["uploads/asked-during-the-run.txt"], "this run had already taken its list: the next one does it");
  assert.equal(state.pruneSuspended, false);
  await f.service.run();
  assert.deepEqual((await f.service.state()).forget, []);
  assert.deepEqual(await attachments(f), []);
});

// The attachments every kept version can still give back.
async function attachments(f) {
  const repository = await f.service.openOwn(await f.service.settings());
  const { snapshots } = await repository.readAll();
  return snapshots.flatMap(({ manifest }) => manifest.files).filter((entry) => entry.k === "attachments" && entry.c.every((id) => repository.has(id, true))).map((entry) => entry.p);
}

test("a forgotten attachment leaves the older versions too, also once the latest no longer holds it", async (t) => {
  const f = await service(t);
  await write(f.dataDir, "uploads/private.txt", "private");
  await write(f.dataDir, "uploads/kept.txt", "kept");
  await f.service.run();
  await nextSecond();
  // Attachments are no longer chosen: the newer versions do not list them, the older one still does.
  await f.service.update({ option: "custom", custom: { attachments: false } });
  await f.service.run();
  const newest = async () => (await (await f.service.openOwn(await f.service.settings())).readAll({ first: true })).snapshots[0].manifest.files.filter((entry) => entry.k === "attachments");
  assert.deepEqual(await newest(), []);
  await nextSecond();
  await f.service.forget("uploads/private.txt");
  await f.service.run();
  assert.deepEqual(await attachments(f), ["uploads/kept.txt"]);
  assert.deepEqual((await f.service.state()).forget, []);
});

test("a damaged older version is set aside instead of stopping every backup", async (t) => {
  const f = await service(t);
  await f.service.run();
  await write(f.dataDir, "projects.json", "{\"a\":1}");
  await f.service.run();
  const packs = async () => (await fs.readdir(path.join(f.root, "packs"), { recursive: true })).filter((name) => name.includes("/")).sort();
  const [older, newest] = (await fs.readdir(path.join(f.root, "snapshots"))).sort();
  for (const name of [older, newest]) {
    // Only one at a time: the other shows the key is right.
    const whole = await fs.readFile(path.join(f.root, "snapshots", name));
    await fs.writeFile(path.join(f.root, "snapshots", name), crypto.randomBytes(200));
    await write(f.dataDir, "projects.json", JSON.stringify({ changed: name }));
    const before = await packs();
    const status = await f.service.run();
    assert.equal(status.lastError, null, status.lastError?.message);
    assert.equal(status.last.status, "complete");
    const after = await packs();
    assert.ok(before.every((pack) => after.includes(pack)), "what the damaged version used is still there");
    assert.ok((await f.service.snapshots(null)).length >= 1);
    assert.ok(!(await fs.readdir(path.join(f.root, "snapshots"))).includes(name));
    assert.ok((await fs.readdir(path.join(f.root, "damaged"))).includes(name), `${whole.length}`);
  }
  assert.equal(f.alerts.length, 2);
});

test("collecting after an interrupted collect leaves no index of a deleted pack", async (t) => {
  const base = await folder(t);
  const repository = await Repository.create(path.join(base, "repo"), { key: crypto.randomBytes(32), recoveryKey: newRecoveryKey() });
  const id = await repository.add(crypto.randomBytes(1000));
  await repository.flush();
  const [first] = await repository.store.list("index");
  // The same chunk listed by a second pack: the first one is left without any id of its own.
  const copy = crypto.randomBytes(16).toString("hex");
  const at = repository.index.get(id);
  await repository.store.put(`packs/${copy.slice(0, 2)}/${copy}`, await repository.store.get(`packs/${first.slice(0, 2)}/${first}`));
  await repository.store.put(`index/${copy}`, await repository.codec.seal(Buffer.from(JSON.stringify([[id, at.offset, at.length]])), `index:${copy}`));
  await repository.loadIndex();
  await repository.collect(new Set([id]), new Set());
  assert.deepEqual(await repository.store.list("index"), [repository.index.get(id).pack]);
  await repository.loadIndex();
  assert.ok(await repository.read(id));
});

test("a cancelled restore cannot come back half gone", async (t) => {
  const dataDir = await folder(t);
  // A crash after the plan was removed: the journal left behind must not block the next restore.
  await write(stagingDir(dataDir), "journal", "{\"t\":\"begin\"}\n");
  await cancelRestore(dataDir);
  await assert.rejects(fs.stat(journalFile(dataDir)), { code: "ENOENT" });
});

test("folders that answer to any case are protected on macOS", () => {
  for (const name of ["Backup/key", "BACKUP/settings.json", "Outgoing-Hold.json"]) assert.equal(safeEntry("data", name), false, name);
  const here = { home: "/Users/me", dataDir: "/Users/me/.noyau/data", workspaceRoot: "/Users/me/projects" };
  for (const at of ["/Users/me/Library/LaunchAgents", "/Users/me/library", "/users/me", "/Users/me/.Noyau/data/x", "/ETC/x"]) assert.equal(safeRoot(at, { ...here, platform: "darwin" }), false, at);
  assert.ok(safeRoot("/Users/me/code/app", { ...here, platform: "darwin" }));
});
