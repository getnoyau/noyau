// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ModuleTrackerStore, trackerConfig } from "./module-tracker.js";

const config = trackerConfig({
  itemLabel: "vidéo", titleField: "name",
  fields: [
    { id: "name", label: "Nom", type: "text", required: true },
    { id: "status", label: "Statut", type: "select", options: ["Pas commencé", "Script prêt", "Posté"] },
    { id: "type", label: "Type", type: "select", options: ["Communauté", "Design"], allowCustom: true },
    { id: "animate", label: "À animer", type: "checkbox" },
    { id: "script", label: "Script", type: "longtext" },
  ],
  archive: { field: "status", value: "Posté" },
});

test("suivi: valeurs par défaut, statut posté archive puis désarchive", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const item = await store.create("m", config, { name: "Teaser", type: "Tutoriel" });
  assert.deepEqual([item.status, item.type, item.animate, item.archivedAt], ["Pas commencé", "Tutoriel", false, null]);
  const posted = await store.edit("m", config, item.id, { status: "Posté", animate: 1 });
  assert.ok(posted.archivedAt);
  assert.equal(posted.animate, true);
  const back = await store.edit("m", config, item.id, { status: "Script prêt" });
  assert.equal(back.archivedAt, null);
  await assert.rejects(() => store.edit("m", config, item.id, { status: "Inventé" }), /invalide/);
  await assert.rejects(() => store.create("m", config, { name: " " }), /Nom requis/);
  await Promise.all([store.create("m", config, { name: "A" }), store.create("m", config, { name: "B" })]);
  assert.equal((await store.list("m")).length, 3, "écritures concurrentes conservées");
  await store.remove("m", item.id);
  assert.equal((await store.list("m")).length, 2);
});

test("suivi: manifeste invalide refusé", () => {
  assert.throws(() => trackerConfig({ fields: [{ id: "x", type: "select", options: [] }] }), /vide/);
  assert.throws(() => trackerConfig({ fields: [{ id: "a", type: "checkbox" }] }), /titre/);
  assert.equal(trackerConfig(null), null);
});

test("suivi: tags ajoutés par l'utilisateur, dédoublonnés, réservés aux champs ouverts", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  await store.create("m", config, { name: "A" });
  const tags = await store.setTags("m", config, "type", [" Tutoriel ", "tutoriel", "Design", "", "Vlog"]);
  assert.deepEqual(tags.type, ["Tutoriel", "Vlog"]);
  assert.deepEqual((await store.tags("m")).type, ["Tutoriel", "Vlog"]);
  assert.equal((await store.list("m")).length, 1, "les éléments restent");
  await assert.rejects(() => store.setTags("m", config, "status", ["X"]), /tags/);
});

test("suivi: ordre manuel, nouvel élément en fin de liste, ids inconnus ignorés", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const a = await store.create("m", config, { name: "A" });
  const b = await store.create("m", config, { name: "B" });
  const c = await store.create("m", config, { name: "C" });
  const sorted = async () => (await store.list("m")).sort((x, y) => x.position - y.position).map((item) => item.name);
  assert.deepEqual(await sorted(), ["A", "B", "C"]);
  await store.reorder("m", [a.id, "inconnu", c.id, a.id]);
  assert.deepEqual(await sorted(), ["A", "C", "B"]);
  await store.create("m", config, { name: "D" });
  assert.equal((await sorted()).at(-1), "D");
  void b;
});

test("suivi: champ image importé, chemin projet, ancien fichier supprimé", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tracker-image-"));
  const projectRoot = path.join(dir, "project");
  await fs.mkdir(path.join(projectRoot, "posts"), { recursive: true });
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  await fs.writeFile(path.join(projectRoot, "posts", "idea.png"), png);
  const config = trackerConfig({ titleField: "title", fields: [{ id: "title", label: "Titre", type: "text" }, { id: "preview", label: "Aperçu", type: "image" }] });
  const module = { id: "image-posts", projectRoot, tracker: config };
  const store = new ModuleTrackerStore(path.join(dir, "data"));
  const item = await store.create(module.id, config, { title: "Idée" });
  assert.equal(item.preview, "");
  await assert.rejects(store.saveImage(module.id, config, item.id, "preview", Buffer.from("not an image at all")), /Format/);
  const uploaded = await store.saveImage(module.id, config, item.id, "preview", png);
  assert.match(uploaded.preview, /^upload:[0-9a-f-]{36}\.png$/);
  const first = await store.image(module, item.id, "preview");
  assert.equal(first.type, "image/png");
  await store.edit(module.id, config, item.id, { preview: "posts/idea.png" });
  await assert.rejects(fs.stat(first.file));
  assert.equal((await store.image(module, item.id, "preview")).file, path.join(projectRoot, "posts", "idea.png"));
  for (const bad of ["../secret.png", "/etc/x.png", "posts/../../x.png", "notes.txt"]) await assert.rejects(store.edit(module.id, config, item.id, { preview: bad }), /Image invalide/);
  await fs.rm(dir, { recursive: true, force: true });
});
