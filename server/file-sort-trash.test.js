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

test("trashByUser : plusieurs fichiers à la corbeille, même récents, puis restaurables", async () => {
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

test("trashByUser : nom invalide ou absent signalé sans bloquer les autres", async () => {
  const { dataDir, service } = await setup();
  try {
    const result = await service.trashByUser("project-demo", ["../x", "absent.txt", "c.txt"]);
    assert.deepEqual(result.trashed.map((item) => item.name), ["c.txt"]);
    assert.deepEqual(result.failed.map((item) => item.name), ["../x", "absent.txt"]);
    await assert.rejects(service.trashByUser("project-demo", []), /Aucun fichier/);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
