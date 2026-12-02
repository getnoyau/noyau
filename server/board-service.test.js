// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BoardService, doingStatus, reviewStatus } from "./board-service.js";

test("le tableau expose les zones de base par défaut, dont « En cours »", async () => {
  const service = new BoardService();
  const columns = await service.columns("alex");
  assert.deepEqual(columns.map((column) => column.id), ["todo", "doing", "review", "done"]);
  assert.equal(columns[1].kind, "doing");
  assert.equal(columns[2].name, "À valider");
  assert.equal(columns[3].kind, "done");

  const toggled = await service.update("alex", "review", { enabled: false });
  assert.equal(toggled.find((c) => c.id === "review").enabled, false);

  const reenabled = await service.update("alex", "review", { enabled: true });
  assert.equal(reenabled.find((c) => c.id === "review").enabled, true);
});

test("ajout, renommage, réordonnancement et suppression d'une zone personnalisée", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-board-test-"));
  const service = new BoardService({ file: path.join(directory, "todo-boards.json") });

  const { column, columns } = await service.add("alex", "Bloqué par le client");
  assert.equal(column.kind, "custom");
  // La zone ajoutée se place juste avant « Terminé ».
  assert.deepEqual(columns.map((item) => item.id), ["todo", "doing", "review", column.id, "done"]);

  const renamed = await service.rename("alex", column.id, "En chantier");
  assert.equal(renamed.find((item) => item.id === column.id).name, "En chantier");

  const reordered = await service.reorder("alex", [column.id, "todo", "doing", "review", "done"]);
  assert.deepEqual(reordered.map((item) => item.id), [column.id, "todo", "doing", "review", "done"]);

  await assert.rejects(() => service.remove("alex", "todo"), /non supprimable/);

  const removed = await service.remove("alex", column.id);
  assert.deepEqual(removed.map((item) => item.id), ["todo", "doing", "review", "done"]);

  // Persistance sur disque: un nouveau service relit la même configuration.
  await service.add("alex", "Bloqué");
  const reloaded = new BoardService({ file: path.join(directory, "todo-boards.json") });
  assert.equal((await reloaded.columns("alex")).length, 5);
  assert.equal((await reloaded.columns("sam")).length, 4);

  await fs.rm(directory, { recursive: true, force: true });
});

test("la reformulation LLM se coupe par profil sans perdre les zones", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-board-correction-"));
  const service = new BoardService({ file: path.join(directory, "todo-boards.json") });

  // La relecture locale ne coute aucun quota: active par defaut.
  assert.equal((await service.settings("alex")).correction, true);
  const { column } = await service.add("alex", "Bloqué");

  await service.setCorrection("alex", false);
  const settings = await service.settings("alex");
  assert.equal(settings.correction, false);
  assert.ok(settings.columns.some((item) => item.id === column.id));

  // Le reglage survit au rechargement, et reste propre a ce profil.
  const reloaded = new BoardService({ file: path.join(directory, "todo-boards.json") });
  assert.equal((await reloaded.settings("alex")).correction, false);
  assert.equal((await reloaded.settings("sam")).correction, true);

  await fs.rm(directory, { recursive: true, force: true });
});

test("la zone À valider peut être désactivée et son statut enabled survit au rechargement", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-board-review-"));
  const service = new BoardService({ file: path.join(directory, "todo-boards.json") });

  const toggled = await service.update("alex", "review", { enabled: false });
  assert.equal(toggled.find((c) => c.id === "review").enabled, false);

  const reloaded = new BoardService({ file: path.join(directory, "todo-boards.json") });
  const settings = await reloaded.settings("alex");
  assert.equal(settings.columns.find((c) => c.id === "review").enabled, false);

  await fs.rm(directory, { recursive: true, force: true });
});


test("une zone « En cours » créée à la main devient la zone en cours, sans doublon", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-board-doing-"));
  try {
    const file = path.join(directory, "todo-boards.json");
    await fs.writeFile(file, JSON.stringify({ alex: { columns: [{ id: "todo", name: "À faire" }, { id: "c-wip", name: "En cours" }, { id: "review", name: "À valider" }, { id: "done", name: "Terminé" }] } }));
    const service = new BoardService({ file });
    const columns = await service.columns("alex");
    assert.deepEqual(columns.map((item) => [item.id, item.kind]), [["todo", "todo"], ["c-wip", "doing"], ["review", "review"], ["done", "done"]]);
    assert.equal(doingStatus(columns), "c-wip");
    assert.equal(reviewStatus(columns), "review");
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("préférences des tâches : style par défaut, inactivité et clôture automatique", async () => {
  const service = new BoardService();
  const initial = await service.settings("alex");
  assert.equal(initial.defaultTaskMode, "kanban");
  assert.equal(initial.staleDays, 14);
  assert.equal(initial.autoClose, "merged");
  const next = await service.setOptions("alex", { defaultTaskMode: "tickets", staleDays: 0, autoClose: "off" });
  assert.deepEqual([next.defaultTaskMode, next.staleDays, next.autoClose], ["tickets", 0, "off"]);
  await assert.rejects(() => service.setOptions("alex", { staleDays: 999 }), /invalide/);
  await assert.rejects(() => service.setOptions("alex", { defaultTaskMode: "jira" }), /inconnu/);
  assert.equal((await service.settings("alex")).columns.length, 4);
});
