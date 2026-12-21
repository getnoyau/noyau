// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { withFileLock } from "./file-lock.js";
import { ProjectFilesService } from "./project-files-service.js";

test("ProjectFilesService handles upload, listing, download and deletion", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-files-test-"));
  try {
    const service = new ProjectFilesService({ dataDir: tempDir });
    const projectId = "project-test-123";

    // 1. Liste initiale vide
    const initialList = await service.list(projectId);
    assert.deepEqual(initialList, []);

    // 2. Save a file
    const file1 = await service.saveFile(projectId, {
      originalname: "test.txt",
      buffer: Buffer.from("hello world", "utf8"),
    });
    assert.equal(file1.name, "test.txt");
    assert.equal(file1.size, 11);
    assert.equal(file1.extension, ".txt");

    // 3. Duplicate save: suffixed automatically
    const file2 = await service.saveFile(projectId, {
      originalname: "test.txt",
      buffer: Buffer.from("hello again", "utf8"),
    });
    assert.equal(file2.name, "test_1.txt");

    // 4. List contains the 2 files
    const list = await service.list(projectId);
    assert.equal(list.length, 2);
    assert.ok(list.some((f) => f.name === "test.txt"));
    assert.ok(list.some((f) => f.name === "test_1.txt"));

    // 5. Safe path read
    const targetPath = await service.getFilePath(projectId, "test.txt");
    const content = await fs.readFile(targetPath, "utf8");
    assert.equal(content, "hello world");

    // 6. Suppression
    await service.deleteFile(projectId, "test.txt");
    const listAfter = await service.list(projectId);
    assert.equal(listAfter.length, 1);
    assert.equal(listAfter[0].name, "test_1.txt");

    // 7. Rejet traversal
    await assert.rejects(
      () => service.getFilePath(projectId, "../../etc/passwd"),
      /File not found/
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});

test("virtual folders: creation, filing, deleted file forgotten, deleted folder without loss", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-folders-"));
  t.after(() => fs.rm(tempDir, { recursive: true, force: true }));
  const service = new ProjectFilesService({ dataDir: tempDir });
  const id = "project-folders";
  await service.saveFile(id, { originalname: "a.png", buffer: Buffer.from("a") });
  await service.saveFile(id, { originalname: "b.mp4", buffer: Buffer.from("b") });
  assert.equal(await service.createFolder(id, "  Screenshots / vidéo "), "Screenshots vidéo");
  assert.equal(await service.createFolder(id, "screenshots vidéo"), "Screenshots vidéo");
  await service.moveFile(id, "a.png", "Screenshots vidéo");
  await assert.rejects(service.moveFile(id, "b.mp4", "Inconnu"), /Folder not found/);
  let listing = await service.listWithFolders(id);
  assert.deepEqual(listing.folders, ["Screenshots vidéo"]);
  assert.equal(listing.files.find((file) => file.name === "a.png").folder, "Screenshots vidéo");
  assert.equal(listing.files.find((file) => file.name === "b.mp4").folder, null);
  await service.deleteFile(id, "a.png");
  assert.deepEqual((await service.readFolders(id)).assign, { "a.png": "Screenshots vidéo" });
  service.listCache?.clear();
  await service.listWithFolders(id);
  assert.deepEqual((await service.readFolders(id)).assign, {});
  await service.moveFile(id, "b.mp4", "Screenshots vidéo");
  await service.deleteFolder(id, "Screenshots vidéo");
  listing = await service.listWithFolders(id);
  assert.deepEqual(listing.folders, []);
  assert.equal(listing.files[0].folder, null);
});

test("several agents filing at once: every move is kept, across processes", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-folders-lock-"));
  t.after(() => fs.rm(tempDir, { recursive: true, force: true }));
  const id = "project-lock";
  const services = Array.from({ length: 4 }, () => new ProjectFilesService({ dataDir: tempDir }));
  for (let index = 0; index < 4; index += 1) await services[0].saveFile(id, { originalname: `f${index}.txt`, buffer: Buffer.from("x") });
  await services[0].createFolder(id, "Reports");
  await Promise.all(services.map((service, index) => service.moveFile(id, `f${index}.txt`, "Reports")));
  // A separate process, as scripts/noyau-file.mjs is, while this one keeps filing.
  await services[0].saveFile(id, { originalname: "other.txt", buffer: Buffer.from("x") });
  const module = new URL("./project-files-service.js", import.meta.url).href;
  const child = promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
    const { ProjectFilesService } = await import(${JSON.stringify(module)});
    const service = new ProjectFilesService({ dataDir: ${JSON.stringify(tempDir)} });
    for (let index = 0; index < 30; index += 1) await service.createFolder(${JSON.stringify(id)}, "child " + index);
    await service.moveFile(${JSON.stringify(id)}, "other.txt", "Reports");
  `]);
  for (let index = 0; index < 30; index += 1) await services[1].createFolder(id, `parent ${index}`);
  await child;
  const { assign, folders } = await services[0].readFolders(id);
  assert.deepEqual(Object.keys(assign).sort(), ["f0.txt", "f1.txt", "f2.txt", "f3.txt", "other.txt"]);
  assert.equal(folders.length, 61);
  assert.deepEqual((await fs.readdir(services[0].foldersDir)).sort(), [`${id}.json`], "no lock left");
});

test("a lock left by a dead process is taken over; a failed change releases its own", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-file-lock-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "index.json");
  await fs.writeFile(`${file}.lock`, "dead");
  await assert.rejects(withFileLock(file, async () => "never", { waitMs: 60 }), /index\.json is busy/);
  const old = new Date(Date.now() - 60_000);
  await fs.utimes(`${file}.lock`, old, old);
  assert.equal(await withFileLock(file, async () => "done"), "done");
  await assert.rejects(withFileLock(file, async () => { throw new Error("refused"); }), /refused/);
  assert.equal(await withFileLock(file, async () => "again", { waitMs: 60 }), "again");
});
