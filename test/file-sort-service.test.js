// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FileSortService } from "../apps/server/file-sort-service.js";

const DAY = 24 * 60 * 60 * 1000;

test("file sort trashes with reasons, protects recent and founder files, restores and purges", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-sort-"));
  let now = Date.now();
  const service = new FileSortService({ dataDir, now: () => now });
  const dir = path.join(dataDir, "project-files", "p1");
  const old = new Date(now - 5 * DAY);
  const put = async (name, content, time = old) => {
    await fs.writeFile(path.join(dir, name), content);
    await fs.utimes(path.join(dir, name), time, time);
  };
  try {
    await fs.mkdir(dir, { recursive: true });
    await put("logo-final.png", "A");
    await put("logo-copy.png", "A");
    await put("logo-v1.png", "B");
    await put("brief.pdf", "C");
    await put("brief-copie.pdf", "C");
    await put("fresh.png", "D", new Date(now));
    await service.markFounder("p1", "brief.pdf");
    await service.markFounder("p1", "brief-copie.pdf");

    await service.start("p1", { agentId: "a1" });
    await assert.rejects(service.start("p1"), /sort is already in progress/);
    const scan = await service.scan("p1");
    assert.deepEqual(scan.find((file) => file.name === "logo-copy.png").duplicates, ["logo-final.png"]);
    assert.equal(scan.find((file) => file.name === "fresh.png").protected, true);
    assert.equal(scan.find((file) => file.name === "brief.pdf").founder, true);

    await assert.rejects(service.trash("p1", "fresh.png", { reason: "test" }), /48 h/);
    await assert.rejects(service.trash("p1", "brief-copie.pdf", { reason: "doublon" }), /uploaded by the founder/);
    await assert.rejects(service.trash("p1", "logo-v1.png", { reason: "x", duplicateOf: "logo-final.png" }), /not an exact duplicate/);
    await assert.rejects(service.trash("p1", "../p2/x.png", { reason: "x" }), /Invalid file name/);
    await assert.rejects(service.trash("p1", "logo-v1.png", {}), /Reason required/);

    await service.trash("p1", "brief-copie.pdf", { reason: "doublon exact", duplicateOf: "brief.pdf" });
    const copy = await service.trash("p1", "logo-copy.png", { reason: "doublon exact", duplicateOf: "logo-final.png" });
    await service.trash("p1", "logo-v1.png", { reason: "version intermédiaire remplacée par logo-final.png" });
    await service.keep("p1", "brief.pdf", { reason: "uploadé par le fondateur" });
    assert.deepEqual(await service.finish("p1", { summary: "3 supprimés" }), { agentId: "a1", deleted: 3 });

    let status = await service.status("p1");
    assert.equal(status.status, "done");
    assert.equal(status.freedBytes, 3);
    assert.equal(status.kept[0].name, "brief.pdf");
    assert.deepEqual((await fs.readdir(dir)).sort(), ["brief.pdf", "fresh.png", "logo-final.png"]);

    await put("logo-copy.png", "Z", new Date(now));
    const restored = await service.restore("p1", copy.id);
    assert.equal(restored.restoredAs, "logo-copy_restaure.png");
    assert.equal(await fs.readFile(path.join(dir, "logo-copy_restaure.png"), "utf8"), "A");

    const forever = status.trash.find((item) => item.name === "brief-copie.pdf");
    await service.deleteForever("p1", forever.id);
    await assert.rejects(service.deleteForever("p1", forever.id), /Item not found in trash/);
    assert.equal((await service.status("p1")).trash.length, 1);
    await put("tmp.txt", "XY");
    await service.trash("p1", "tmp.txt", { reason: "export temporaire" });
    assert.deepEqual(await service.emptyTrash("p1"), { count: 2, size: 3 });
    assert.deepEqual(await fs.readdir(path.join(dataDir, "project-files-trash", "p1")), []);

    now += 31 * DAY;
    status = await service.status("p1");
    assert.equal(status.trash.length, 0);
    assert.deepEqual(await fs.readdir(path.join(dataDir, "project-files-trash", "p1")), []);
    assert.equal(status.deleted.length, 3);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("expireOld moves stale agent files to trash and spares founder uploads", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-expire-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const files = path.join(dataDir, "project-files", "proj-a");
  await fs.mkdir(files, { recursive: true });
  const old = new Date(Date.now() - 40 * 86400000);
  for (const name of ["agent-old.png", "founder-old.pdf", "fresh.txt"]) await fs.writeFile(path.join(files, name), name);
  await fs.utimes(path.join(files, "agent-old.png"), old, old);
  await fs.utimes(path.join(files, "founder-old.pdf"), old, old);
  const service = new FileSortService({ dataDir });
  await service.markFounder("proj-a", "founder-old.pdf");

  assert.equal(await service.expireOld("proj-a"), 1);
  assert.deepEqual((await fs.readdir(files)).sort(), ["founder-old.pdf", "fresh.txt"]);
  const status = await service.status("proj-a");
  assert.equal(status.trash.length, 1);
  assert.equal(status.trash[0].name, "agent-old.png");
  await service.restore("proj-a", status.trash[0].id);
  assert.ok((await fs.readdir(files)).includes("agent-old.png"));
  assert.equal(await service.expireOld("proj-a"), 0);
});
