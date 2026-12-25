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

test("tracker: defaults, posted status archives then unarchives", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const item = await store.create("m", config, { name: "Teaser", type: "Tutoriel" });
  assert.deepEqual([item.status, item.type, item.animate, item.archivedAt], ["Pas commencé", "Tutoriel", false, null]);
  const posted = await store.edit("m", config, item.id, { status: "Posté", animate: 1 });
  assert.ok(posted.archivedAt);
  assert.equal(posted.animate, true);
  const back = await store.edit("m", config, item.id, { status: "Script prêt" });
  assert.equal(back.archivedAt, null);
  await assert.rejects(() => store.edit("m", config, item.id, { status: "Inventé" }), /Invalid value/);
  await assert.rejects(() => store.create("m", config, { name: " " }), /Nom is required/);
  await Promise.all([store.create("m", config, { name: "A" }), store.create("m", config, { name: "B" })]);
  assert.equal((await store.list("m")).length, 3, "écritures concurrentes conservées");
  await store.remove("m", item.id);
  assert.equal((await store.list("m")).length, 2);
});

test("tracker: invalid manifest refused", () => {
  assert.throws(() => trackerConfig({ fields: [{ id: "x", type: "select", options: [] }] }), { publicCode: "tracker-choices-empty" });
  assert.throws(() => trackerConfig({ fields: [{ id: "a", type: "checkbox" }] }), { publicCode: "tracker-title-missing" });
  assert.equal(trackerConfig(null), null);
});

test("tracker: detail fields are kept out of the row, except the title and required fields", () => {
  const parsed = trackerConfig({ titleField: "name", fields: [
    { id: "name", type: "text", detail: true },
    { id: "owner", type: "text", required: true, detail: true },
    { id: "postedAt", type: "text", detail: true },
    { id: "networks", type: "select", options: ["TikTok"], allowCustom: true, detail: true },
    { id: "tiktok", type: "text", detail: "yes" },
    { id: "instagram", type: "text" },
  ] });
  assert.deepEqual(parsed.fields.filter((field) => field.detail).map((field) => field.id), ["postedAt", "networks"]);
  assert.equal("detail" in parsed.fields.find((field) => field.id === "instagram"), false);
});

test("tracker: a long link fits in a detail field", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const links = trackerConfig({ fields: [{ id: "name", type: "text" }, { id: "tiktok", type: "text", detail: true }] });
  const link = `https://example.com/video?share=${"a".repeat(300)}`;
  assert.equal((await store.create("m", links, { name: "A", tiktok: link })).tiktok, link);
  await fs.rm(store.directory, { recursive: true, force: true });
});

test("tracker: a module without an archive clears an old archive date on the next save", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const item = await store.create("m", config, { name: "Teaser", status: "Posté" });
  assert.ok(item.archivedAt);
  const open = { ...config, archive: null };
  const saved = await store.edit("m", open, item.id, { animate: true });
  assert.deepEqual([saved.archivedAt, saved.status], [null, "Posté"]);
  assert.equal((await store.list("m"))[0].archivedAt, null);
  await fs.rm(store.directory, { recursive: true, force: true });
});

test("tracker: user-added tags, deduplicated, reserved for open fields", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  await store.create("m", config, { name: "A" });
  const tags = await store.setTags("m", config, "type", [" Tutoriel ", "tutoriel", "Design", "", "Vlog"]);
  assert.deepEqual(tags.type, ["Tutoriel", "Vlog"]);
  assert.deepEqual((await store.tags("m")).type, ["Tutoriel", "Vlog"]);
  assert.equal((await store.list("m")).length, 1, "les éléments restent");
  await assert.rejects(() => store.setTags("m", config, "status", ["X"]), { publicCode: "tracker-tags-unsupported" });
});

test("tracker: manual order, new item at the end of the list, unknown ids ignored", async () => {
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

test("tracker: imported image field, project path, old file deleted", async () => {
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
  await assert.rejects(store.saveImage(module.id, config, item.id, "preview", Buffer.from("not an image at all")), { publicCode: "unsupported-image-format" });
  const uploaded = await store.saveImage(module.id, config, item.id, "preview", png);
  assert.match(uploaded.preview, /^upload:[0-9a-f-]{36}\.png$/);
  const first = await store.image(module, item.id, "preview");
  assert.equal(first.type, "image/png");
  await store.edit(module.id, config, item.id, { preview: "posts/idea.png" });
  await assert.rejects(fs.stat(first.file));
  assert.equal((await store.image(module, item.id, "preview")).file, path.join(projectRoot, "posts", "idea.png"));
  for (const bad of ["../secret.png", "/etc/x.png", "posts/../../x.png", "notes.txt"]) await assert.rejects(store.edit(module.id, config, item.id, { preview: bad }), { publicCode: "tracker-image-invalid" });
  await fs.rm(dir, { recursive: true, force: true });
});

const gallery = trackerConfig({
  view: "gallery", titleField: "title",
  fields: [
    { id: "title", label: "Title", type: "text", required: true },
    { id: "status", label: "Status", type: "select", options: ["Ready", "Published"] },
    { id: "description", label: "Description", type: "longtext" },
    { id: "cover", label: "Cover", type: "image" },
    { id: "video", label: "Video", type: "video" },
  ],
});

test("tracker gallery: view and special fields are derived from the manifest", () => {
  assert.deepEqual([gallery.view, gallery.coverField, gallery.videoField, gallery.descriptionField], ["gallery", "cover", "video", "description"]);
  assert.equal(config.view, "list");
});

test("tracker merge: manual fields win over agent upserts, release gives them back", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const { item, created } = await store.upsert("m", gallery, "welcome", { title: "Welcome", description: "agent text" });
  assert.equal(created, true);
  await store.edit("m", gallery, item.id, { title: "My title" });
  const again = (await store.upsert("m", gallery, "welcome", { title: "Agent title", description: "newer agent text", status: "Published" })).item;
  assert.deepEqual([again.title, again.description, again.status, again.id], ["My title", "newer agent text", "Published", item.id]);
  assert.deepEqual(again.manual, ["title"]);
  await store.edit("m", gallery, item.id, { _release: ["title"] });
  assert.equal((await store.upsert("m", gallery, "welcome", { title: "Agent title" })).item.title, "Agent title");
  assert.equal((await store.list("m")).length, 1);
  await assert.rejects(store.upsert("m", gallery, "../x", {}), { publicCode: "tracker-key-invalid" });
});

test("tracker merge: an item deleted by hand is not recreated by the agent", async () => {
  const store = new ModuleTrackerStore(await fs.mkdtemp(path.join(os.tmpdir(), "tracker-")));
  const { item } = await store.upsert("m", gallery, "a", { title: "A" });
  await store.remove("m", item.id);
  assert.deepEqual(await store.upsert("m", gallery, "a", { title: "A" }), { skipped: "deleted", key: "a" });
  assert.equal((await store.list("m")).length, 0);
});

test("tracker video: magic bytes, confinement, upload cleanup", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tracker-"));
  const store = new ModuleTrackerStore(dir);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-"));
  const item = await store.create("m", gallery, { title: "V" });
  await fs.mkdir(store.videosDir("m"), { recursive: true });
  const fake = path.join(store.videosDir("m"), ".incoming-1");
  await fs.writeFile(fake, "not a video at all");
  await assert.rejects(store.saveVideo("m", gallery, item.id, "video", fake), { publicCode: "unsupported-video-format" });
  await assert.rejects(fs.stat(fake));
  const real = path.join(store.videosDir("m"), ".incoming-2");
  await fs.writeFile(real, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(40)]));
  const saved = await store.saveVideo("m", gallery, item.id, "video", real);
  assert.match(saved.video, /^upload:[0-9a-f-]{36}\.mp4$/);
  const module = { id: "m", tracker: gallery, projectRoot: root };
  assert.equal((await store.video(module, item.id, "video")).type, "video/mp4");
  await assert.rejects(store.edit("m", gallery, item.id, { video: "../../etc/x.mp4" }), { publicCode: "tracker-video-invalid" });
  await assert.rejects(store.edit("m", gallery, item.id, { video: "/abs/x.mp4" }), { publicCode: "tracker-video-invalid" });
  await fs.writeFile(path.join(root, "out.mp4"), "x");
  await fs.symlink("/etc/hostname", path.join(root, "link.mp4"));
  await store.edit("m", gallery, item.id, { video: "out.mp4" });
  assert.equal((await store.video(module, item.id, "video")).file, path.join(root, "out.mp4"));
  await assert.rejects(fs.stat(path.join(store.videosDir("m"), saved.video.slice(7))));
  await store.edit("m", gallery, item.id, { video: "link.mp4" });
  await assert.rejects(store.video(module, item.id, "video"), { publicCode: "video-not-found" });
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rm(root, { recursive: true, force: true });
});
