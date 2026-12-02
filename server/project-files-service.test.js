// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ProjectFilesService } from "./project-files-service.js";

test("ProjectFilesService gère le téléversement, listing, téléchargement et suppression", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-files-test-"));
  try {
    const service = new ProjectFilesService({ dataDir: tempDir });
    const projectId = "project-test-123";

    // 1. Liste initiale vide
    const initialList = await service.list(projectId);
    assert.deepEqual(initialList, []);

    // 2. Sauvegarde d'un fichier
    const file1 = await service.saveFile(projectId, {
      originalname: "test.txt",
      buffer: Buffer.from("hello world", "utf8"),
    });
    assert.equal(file1.name, "test.txt");
    assert.equal(file1.size, 11);
    assert.equal(file1.extension, ".txt");

    // 3. Sauvegarde doublon: suffixé automatiquement
    const file2 = await service.saveFile(projectId, {
      originalname: "test.txt",
      buffer: Buffer.from("hello again", "utf8"),
    });
    assert.equal(file2.name, "test_1.txt");

    // 4. Liste contient les 2 fichiers
    const list = await service.list(projectId);
    assert.equal(list.length, 2);
    assert.ok(list.some((f) => f.name === "test.txt"));
    assert.ok(list.some((f) => f.name === "test_1.txt"));

    // 5. Lecture chemin sécurisé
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
      /Fichier introuvable/
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});

test("dossiers virtuels : création, rangement, fichier supprimé oublié, dossier supprimé sans perte", async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-folders-"));
  t.after(() => fs.rm(tempDir, { recursive: true, force: true }));
  const service = new ProjectFilesService({ dataDir: tempDir });
  const id = "project-folders";
  await service.saveFile(id, { originalname: "a.png", buffer: Buffer.from("a") });
  await service.saveFile(id, { originalname: "b.mp4", buffer: Buffer.from("b") });
  assert.equal(await service.createFolder(id, "  Screenshots / vidéo "), "Screenshots vidéo");
  assert.equal(await service.createFolder(id, "screenshots vidéo"), "Screenshots vidéo");
  await service.moveFile(id, "a.png", "Screenshots vidéo");
  await assert.rejects(service.moveFile(id, "b.mp4", "Inconnu"), /Dossier introuvable/);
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
