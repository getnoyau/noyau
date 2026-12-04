// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FileSortService, TRASH_DAYS } from "./file-sort-service.js";

async function setup() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-trash-"));
  const files = path.join(dataDir, "project-files", "project-demo");
  await fs.mkdir(files, { recursive: true });
  for (const name of ["a.txt", "b.txt", "c.txt"]) await fs.writeFile(path.join(files, name), name);
  return { dataDir, files, service: new FileSortService({ dataDir }) };
}

test("trashByUser: several files to the trash, even recent ones, then restorable", async () => {
  const { dataDir, files, service } = await setup();
  try {
    const result = await service.trashByUser("project-demo", ["a.txt", "b.txt", "b.txt"]);
    assert.deepEqual(result.trashed.map((item) => item.name), ["a.txt", "b.txt"]);
    assert.equal(result.failed.length, 0);
    assert.equal(result.trashDays, TRASH_DAYS);
    assert.deepEqual((await fs.readdir(files)).sort(), ["c.txt"]);
    const status = await service.status("project-demo");
    assert.equal(status.trash.length, 2);
    assert.ok(status.trash.every((item) => item.manual && item.expiresAt));
    await service.restore("project-demo", result.trashed[0].id);
    assert.deepEqual((await fs.readdir(files)).sort(), ["a.txt", "c.txt"]);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("trashByUser: invalid or missing name reported without blocking the others", async () => {
  const { dataDir, service } = await setup();
  try {
    const result = await service.trashByUser("project-demo", ["../x", "absent.txt", "c.txt"]);
    assert.deepEqual(result.trashed.map((item) => item.name), ["c.txt"]);
    assert.deepEqual(result.failed.map((item) => item.name), ["../x", "absent.txt"]);
    await assert.rejects(service.trashByUser("project-demo", []), /No files to delete/);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("maintenance expires indexed trash by trash date, measuring only files removed", async (t) => {
  const { dataDir, service } = await setup();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  let now = Date.now();
  service.now = () => now;
  const dayMs = 86_400_000;
  await service.trashByUser("project-demo", ["a.txt"]);
  now += TRASH_DAYS * dayMs;
  await service.trashByUser("project-demo", ["b.txt"]);
  assert.deepEqual(await service.purgeAll({ expire: false }), { done: 0, freed: 0, failed: 0 });
  now++;
  assert.deepEqual(await service.purgeAll({ expire: false }), { done: 1, freed: 5, failed: 0 });
  assert.deepEqual((await service.status("project-demo")).trash.map((item) => item.name), ["b.txt"]);
});

test("maintenance keeps recently trashed old files and purges expired unindexed trash", async (t) => {
  const { dataDir, files, service } = await setup();
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  let now = Date.now();
  service.now = () => now;
  const dayMs = 86_400_000;
  const oldTime = new Date(now - 60 * dayMs);
  await fs.utimes(path.join(files, "a.txt"), oldTime, oldTime);
  await service.trashByUser("project-demo", ["a.txt"]);
  const orphanDir = path.join(dataDir, "project-files-trash", "deleted-project");
  const orphanFile = path.join(orphanDir, "orphan.bin");
  await fs.mkdir(orphanDir, { recursive: true });
  await fs.writeFile(orphanFile, "123456");
  await fs.utimes(orphanFile, oldTime, oldTime);

  assert.deepEqual(await service.purgeAll({ expire: false }), { done: 1, freed: 6, failed: 0 });
  assert.equal((await service.status("project-demo")).trash.length, 1);
  await assert.rejects(fs.stat(orphanDir), { code: "ENOENT" });
});
