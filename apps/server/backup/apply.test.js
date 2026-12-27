// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { applyRestore } from "./apply.js";
import { newRecoveryKey } from "./format.js";
import { Repository } from "./repository.js";
import { cancelRestore, describeSnapshot, journalFile, pendingRestore, stage } from "./restore.js";
import { runBackup } from "./run.js";

const applyModule = fileURLToPath(new URL("./apply.js", import.meta.url));
const write = async (root, relative, content) => {
  await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await fs.writeFile(path.join(root, relative), content);
};

/** Every file and link under the folder, by content; the backup's own folder is the restore's working space. */
async function contents(root) {
  const found = {};
  const visit = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const relative = path.relative(root, file);
      if (relative === path.join("data", "backup")) continue;
      if (entry.isDirectory()) await visit(file);
      else found[relative] = entry.isSymbolicLink() ? `-> ${await fs.readlink(file)}` : (await fs.readFile(file)).toString("base64");
    }
  };
  await visit(root);
  return found;
}

/** A small install whose state changed since its backup, with a full restore staged and ready. */
async function staged(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-backup-apply-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const live = path.join(base, "live");
  const data = path.join(live, "data");
  const home = path.join(live, "home");
  const workspaceRoot = path.join(live, "work");
  await write(data, "projects.json", JSON.stringify({ p1: { name: "App", rootPath: path.join(workspaceRoot, "app") } }));
  await write(data, "sessions.json", "{}");
  await write(data, "vault/v1.json", "then");
  await write(data, "project-files/p1/brief.txt", "then");
  await write(path.join(workspaceRoot, "app"), "notes.md", "then");
  const repository = await Repository.create(path.join(base, "repo"), { key: crypto.randomBytes(32), recoveryKey: newRecoveryKey() });
  const run = await runBackup(repository, { dataDir: data, home, workspaceRoot, projects: [{ id: "p1", name: "App", root: path.join(workspaceRoot, "app") }], uploadNames: {} });
  await write(data, "projects.json", "today");
  await write(data, "vault/v1.json", "today");
  await write(data, "vault/v2.json", "added today");
  await write(data, "project-files/p1/brief.txt", "today");
  await write(data, "brand-new.bin", crypto.randomBytes(5000));
  await write(path.join(workspaceRoot, "app"), "notes.md", "today");
  await stage(repository, await describeSnapshot(repository, run.name), { type: "all" }, { home, dataDir: data, workspaceRoot });
  const copy = path.join(base, "copy");
  await fs.cp(live, copy, { recursive: true });
  const today = await contents(live);
  const reset = async () => { await fs.rm(live, { recursive: true, force: true }); await fs.cp(copy, live, { recursive: true }); };
  return { live, data, home, today, reset };
}

const failAt = (at) => { let count = 0; return () => { count += 1; if (count === at) throw Object.assign(new Error("No space left"), { code: "ENOSPC" }); }; };
/** Applies the restore in another process that dies at the given step, as a power cut would. */
const crashAt = (data, at) => spawnSync(process.execPath, ["--input-type=module", "-e",
  `import { applyRestore } from ${JSON.stringify(applyModule)}; let count = 0;
   await applyRestore(${JSON.stringify(data)}, { step: () => { count += 1; if (count === ${at}) process.exit(7); } });`]).status;

async function countSteps(f) {
  let count = 0;
  const report = await applyRestore(f.data, { home: f.home, step: () => { count += 1; } });
  assert.equal(report.status, "restored");
  assert.deepEqual(report.failed, []);
  const after = await contents(f.live);
  assert.equal(Buffer.from(after["work/app/notes.md"], "base64").toString(), "then");
  assert.equal(after["data/vault/v2.json"], undefined, "what is newer than the backup is set aside");
  assert.equal(await fs.readFile(path.join(report.setAside, "data", "vault", "v2.json"), "utf8"), "added today");
  assert.equal(await pendingRestore(f.data), null);
  return count;
}

test("a failure at any step of a full restore puts today's files back, byte for byte", async (t) => {
  const f = await staged(t);
  const steps = await countSteps(f);
  assert.ok(steps > 20, `${steps} steps`);
  for (let at = 1; at <= steps; at += 1) {
    await f.reset();
    const report = await applyRestore(f.data, { home: f.home, step: failAt(at) });
    assert.equal(report.status, "unchanged", `step ${at}`);
    assert.deepEqual(await contents(f.live), f.today, `after the failure at step ${at}`);
    assert.equal(await applyRestore(f.data, { home: f.home }), null, "the next start has nothing to apply");
    assert.deepEqual(await contents(f.live), f.today, `after a second start, step ${at}`);
  }
});

test("a crash at any step is undone by the next start", async (t) => {
  const f = await staged(t);
  const steps = await countSteps(f);
  for (let at = 1; at <= steps; at += 1) {
    await f.reset();
    assert.equal(crashAt(f.data, at), 7, `step ${at}`);
    const report = await applyRestore(f.data, { home: f.home });
    assert.equal(report.status, "unchanged", `step ${at}`);
    assert.deepEqual(await contents(f.live), f.today, `after the crash at step ${at}`);
    assert.equal(await applyRestore(f.data, { home: f.home }), null);
  }
});

test("a crash in the middle of undoing is finished by the next start", async (t) => {
  const f = await staged(t);
  const steps = await countSteps(f);
  await f.reset();
  assert.equal(crashAt(f.data, steps - 1), 7);
  const halfway = path.join(f.live, "..", "halfway");
  await fs.cp(f.live, halfway, { recursive: true });
  let undoing = 0;
  await applyRestore(f.data, { home: f.home, step: () => { undoing += 1; } });
  for (let at = 1; at <= undoing; at += 1) {
    await fs.rm(f.live, { recursive: true, force: true });
    await fs.cp(halfway, f.live, { recursive: true });
    assert.equal(crashAt(f.data, at), 7, `undo step ${at}`);
    await applyRestore(f.data, { home: f.home });
    assert.deepEqual(await contents(f.live), f.today, `after a crash at undo step ${at}`);
  }
});

test("when today's files cannot be put back it refuses to go on, and keeps what it needs", async (t) => {
  const f = await staged(t);
  const steps = await countSteps(f);
  await f.reset();
  let count = 0;
  const stuck = () => { count += 1; if (count >= steps - 1) throw new Error("disk gone"); };
  await assert.rejects(applyRestore(f.data, { home: f.home, step: stuck }), /does not start on half a state/);
  assert.ok(await fs.stat(journalFile(f.data)));
  await assert.rejects(cancelRestore(f.data), { code: "restore-unfinished" });
  assert.equal((await applyRestore(f.data, { home: f.home })).status, "unchanged");
  assert.deepEqual(await contents(f.live), f.today);
});

test("too little free space stops the restore before anything moves", async (t) => {
  const f = await staged(t);
  const report = await applyRestore(f.data, { home: f.home, available: async () => 1000 });
  assert.equal(report.status, "unchanged");
  assert.match(report.reason, /Not enough free space/);
  assert.deepEqual(await contents(f.live), f.today);
});
