// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NotesService } from "./notes.js";
import { NoteFiles } from "./note-files.js";
import { LocalVault, ObsidianSync, attachmentDir, joinNote, mergeFront, noyauToVault, splitNote, vaultPath, vaultToNoyau } from "./obsidian-sync.js";

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const quiet = { error() {}, warn() {} };
let tick = Date.UTC(2026, 10, 28, 9) / 1000;

async function write(root, rel, data) {
  const full = path.join(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  // Date distincte à chaque écriture : la synchro compare date + taille.
  tick += 10;
  await fs.utimes(full, tick, tick);
}

async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-obsidian-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const dir = path.join(base, "data");
  const roots = path.join(base, "coffres");
  const vault = path.join(roots, "Mon coffre");
  await fs.mkdir(vault, { recursive: true });
  let clock = Date.UTC(2026, 10, 28, 9);
  const now = () => (clock += 1000);
  const notes = new NotesService({ dir, now });
  await notes.load();
  const files = new NoteFiles({ dir, notes, now });
  await files.load();
  const admins = new Set(["admin"]);
  const sync = new ObsidianSync({ dir, notes, files, isAdmin: (id) => admins.has(id), dataDir: dir, appRoot: path.join(base, "app"), home: path.join(base, "home"), now, log: quiet, watch: false });
  await sync.load();
  await write(vault, ".obsidian/app.json", JSON.stringify({ attachmentFolderPath: "Pièces" }));
  await write(vault, "Accueil.md", "---\ntags: [projet, orbit]\naliases:\n  - Maison\ncouleur: bleu\n---\n\n# Bienvenue\n\nVoir [[Réunion]] et [[Réunion#Décisions|les décisions]], puis [[Inconnue]].\n\n![[schema.png|300]]\n\n```js\nconst lien = \"[[Réunion]]\";\n```\n");
  await write(vault, "Travail/Réunion.md", "## Décisions\n\n- [ ] Envoyer le devis #urgent\n- ==surligné== et ~~barré~~ et $x^2$\n\n> [!warning]- Repliée\n> Contenu\n\n[^1]: Note de bas de page\n\nRetour à [[Maison]].\n");
  await write(vault, "Pièces/schema.png", PNG);
  await write(vault, ".trash/Ancienne.md", "Déjà supprimée");
  await write(vault, ".obsidian/workspace.md", "ignoré");
  return { base, dir, roots, vault, notes, files, sync, now, admins };
}

const read = (root, rel) => fs.readFile(path.join(root, rel), "utf8");
const exists = (root, rel) => fs.access(path.join(root, rel)).then(() => true, () => false);
const byTitle = (notes, title) => Object.values(notes.notes.all()).find((note) => note.title === title);

test("chemins, front matter et liens : conversions sans perte", () => {
  assert.equal(vaultPath("a/./b.md"), "a/b.md");
  assert.equal(vaultPath("../x.md"), null);
  assert.equal(vaultPath(".obsidian/app.json"), null);
  assert.equal(vaultPath("a/.trash/x.md"), null);
  const source = "---\ntitle: X\ntags:\n  - a\n  - b\nextra: {k: v}\n---\n\nCorps\n\n";
  const split = splitNote(source);
  assert.deepEqual(split.data.tags, ["a", "b"]);
  assert.equal(joinNote(split), source);
  assert.equal(joinNote({ ...split, front: mergeFront(split.front, ["a", "b"]) }), source);
  assert.equal(mergeFront(split.front, ["c d", "true"]), "title: X\ntags:\n  - c d\n  - \"true\"\nextra: {k: v}");
  assert.equal(mergeFront("tags: [a]\nx: 1", []), "x: 1");
  assert.equal(mergeFront(null, []), null);
  assert.equal(mergeFront(null, ["t"]), "tags:\n  - t");
  assert.equal(joinNote(splitNote("Sans front\n")), "Sans front\n");
  assert.equal(attachmentDir("/", "a"), "");
  assert.equal(attachmentDir("./", "a/b"), "a/b");
  assert.equal(attachmentDir("./img", "a"), "a/img");
  assert.equal(attachmentDir("Pièces", "a"), "Pièces");

  const ids = { Note: "note-1", "Dossier/Autre": "note-2" };
  const body = "[[Note]] [[Note|alias]] [[Note#Titre]] [[Absente]] ![[img.png|300]] ![[Note]] `[[Note]]`";
  const noyau = vaultToNoyau(body, { resolveNote: (target) => ids[target] || null, resolveFile: (target) => (target === "img.png" ? { id: "a".repeat(32), name: "img.png" } : null) });
  assert.equal(noyau, `[Note](?note=note-1) [alias](?note=note-1) [Note#Titre](?note=note-1#Titre) [[Absente]] ![300](/api/notes/files/${"a".repeat(32)}/img.png) ![[Note]] \`[[Note]]\``);
  const back = noyauToVault(noyau, { noteTarget: (id) => (id === "note-1" ? "Note" : null), fileTarget: (id, name) => name });
  assert.equal(back, body);
});

test("coffre serveur : réservé à l'administrateur, racines vérifiées", async (t) => {
  const { sync, roots, vault, dir, base } = await setup(t);
  await assert.rejects(sync.addLink("alex", { mode: "server", path: vault }), /administrateurs/);
  await assert.rejects(sync.addLink("admin", { mode: "server", path: vault }), /Aucune racine/);
  await assert.rejects(sync.setRoots("alex", [roots]), /administrateurs/);
  await assert.rejects(sync.setRoots("admin", ["relatif/x"]), /absolu/);
  await sync.setRoots("admin", [roots, base]);
  await assert.rejects(sync.resolveVault("coffre"), /absolu/);
  await assert.rejects(sync.resolveVault(path.join(roots, "absent")), /introuvable/);
  await assert.rejects(sync.resolveVault(dir), /Noyau/);
  await fs.mkdir(path.join(base, "home", "Documents"), { recursive: true });
  await assert.rejects(sync.resolveVault(base), /dossier personnel/);
  await assert.rejects(sync.resolveVault(path.join(vault, ".obsidian")), /caché/);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-obsidian-dehors-"));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await fs.symlink(outside, path.join(roots, "lien"));
  await assert.rejects(sync.resolveVault(path.join(roots, "lien")), /racine autorisée/);
  await sync.setRoots("admin", [roots]);
  const link = await sync.addLink("admin", { mode: "server", path: vault });
  assert.equal(link.name, "Mon coffre");
  await assert.rejects(sync.addLink("admin", { mode: "server", path: vault, notebookId: undefined }), /déjà relié/);
  // Lien symbolique sortant du coffre : jamais suivi.
  await fs.writeFile(path.join(outside, "secret.md"), "secret");
  await fs.symlink(path.join(outside, "secret.md"), path.join(vault, "Fuite.md"));
  await sync.sync("admin", link.id);
  assert.equal(byTitle(sync.notes, "Fuite"), undefined);
});

test("coffre serveur : import, export fidèle, conflits, renommage et corbeilles", async (t) => {
  const { sync, roots, vault, notes, files } = await setup(t);
  await sync.setRoots("admin", [roots]);
  const link = await sync.addLink("admin", { mode: "server", path: vault });
  const first = await sync.sync("admin", link.id);
  assert.equal(first.created, 2);
  assert.deepEqual(first.errors, []);
  const home = byTitle(notes, "Accueil");
  const meeting = byTitle(notes, "Réunion");
  assert.equal(meeting.folder, "Travail");
  assert.deepEqual(home.tags, ["projet", "orbit"]);
  assert.equal(byTitle(notes, "Ancienne"), undefined);
  assert.equal(byTitle(notes, "workspace"), undefined);
  assert.match(home.body, new RegExp(`Voir \\[Réunion\\]\\(\\?note=${meeting.id}\\) et \\[les décisions\\]\\(\\?note=${meeting.id}#D%C3%A9cisions\\), puis \\[\\[Inconnue\\]\\]`));
  assert.match(home.body, /!\[300\]\(\/api\/notes\/files\/[0-9a-f]{32}\/schema\.png\)/);
  assert.match(home.body, /const lien = "\[\[Réunion\]\]";/, "lien dans un bloc de code laissé intact");
  assert.match(meeting.body, new RegExp(`Retour à \\[Maison\\]\\(\\?note=${home.id}\\)`), "alias du front matter résolu");
  const fileIdMatch = /files\/([0-9a-f]{32})\//.exec(home.body)[1];
  assert.deepEqual(await files.raw(fileIdMatch), PNG);

  // Rien n'a changé : aucun fichier réécrit.
  const before = await read(vault, "Accueil.md");
  const idle = await sync.sync("admin", link.id);
  assert.equal(idle.created + idle.updated + idle.pushed, 0);
  assert.equal(await read(vault, "Accueil.md"), before);

  // Noyau -> coffre : front matter et champs inconnus gardés, liens réécrits en [[…]].
  await notes.update("admin", home.id, { body: `${home.body}\n\nAjout depuis Noyau.`, tags: ["projet"] });
  const pushed = await sync.sync("admin", link.id);
  assert.equal(pushed.pushed, 1);
  const text = await read(vault, "Accueil.md");
  assert.match(text, /^---\ntags: \[projet\]\naliases:\n {2}- Maison\ncouleur: bleu\n---\n\n# Bienvenue/);
  assert.match(text, /Voir \[\[Réunion\]\] et \[\[Réunion#Décisions\|les décisions\]\], puis \[\[Inconnue\]\]\./);
  assert.match(text, /!\[\[schema\.png\|300\]\]/);
  assert.match(text, /Ajout depuis Noyau\.\n$/);
  assert.equal((await sync.sync("admin", link.id)).pushed, 0, "l'écriture confirmée n'est pas relue comme un changement");

  // Coffre -> Noyau : fichier modifié, nouvelle note, nouvelle pièce jointe dans le dossier réglé.
  await write(vault, "Travail/Réunion.md", "## Décisions\n\nTout validé.\n");
  await write(vault, "Idées/Nouvelle.md", "Lien vers [[Accueil]]");
  const pulled = await sync.sync("admin", link.id);
  assert.equal(pulled.updated, 1);
  assert.equal(pulled.created, 1);
  assert.equal(notes.notes.get(meeting.id).body, "## Décisions\n\nTout validé.");
  assert.equal(byTitle(notes, "Nouvelle").folder, "Idées");
  assert.match(byTitle(notes, "Nouvelle").body, new RegExp(`\\[Accueil\\]\\(\\?note=${home.id}\\)`));

  // Note créée dans Noyau avec une pièce jointe : fichier écrit, pièce jointe dans « Pièces ».
  const stored = await files.put(Buffer.from("%PDF-1.4 devis"));
  const id = typeof stored === "string" ? stored : stored.id;
  const created = await notes.create("admin", { notebookId: link.notebookId, title: "Devis / 2026", folder: "Travail", body: `Voir [devis.pdf](/api/notes/files/${id}/devis.pdf) et [Réunion](?note=${meeting.id})` });
  await sync.sync("admin", link.id);
  assert.equal(await read(vault, "Travail/Devis 2026.md"), "Voir [[devis.pdf]] et [[Réunion]]\n");
  assert.equal(await read(vault, "Pièces/devis.pdf"), "%PDF-1.4 devis");

  // Conflit : modifié des deux côtés -> Noyau garde sa version, copie « conflit Noyau » dans le coffre.
  await notes.update("admin", meeting.id, { body: "Version Noyau" });
  await write(vault, "Travail/Réunion.md", "Version Obsidian\n");
  const conflict = await sync.sync("admin", link.id);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(notes.notes.get(meeting.id).body, "Version Noyau");
  assert.equal(await read(vault, "Travail/Réunion.md"), "Version Obsidian\n");
  assert.equal(await read(vault, conflict.conflicts[0].path), "Version Noyau\n");
  assert.match(conflict.conflicts[0].path, /^Travail\/Réunion \(conflit Noyau \d{4}-\d{2}-\d{2}\)\.md$/);
  const again = await sync.sync("admin", link.id);
  assert.equal(again.conflicts.length + again.created, 0, "la copie de conflit n'est pas réimportée");

  // Renommage dans Noyau = renommage du fichier.
  await notes.update("admin", created.id, { title: "Devis signé" });
  await sync.sync("admin", link.id);
  assert.equal(await exists(vault, "Travail/Devis 2026.md"), false);
  assert.equal(await read(vault, "Travail/Devis signé.md"), "Voir [[devis.pdf]] et [[Réunion]]\n");

  // Renommage dans le coffre : la note suit sans doublon.
  await fs.rename(path.join(vault, "Idées/Nouvelle.md"), path.join(vault, "Idées/Renommée.md"));
  const renamed = await sync.sync("admin", link.id);
  assert.equal(renamed.created, 0);
  assert.equal(renamed.trashed, 0);
  const moved = byTitle(notes, "Renommée");
  assert.equal(moved?.folder, "Idées");
  assert.equal(byTitle(notes, "Nouvelle"), undefined);
  assert.equal((await sync.sync("admin", link.id)).updated, 0);

  // Suppressions : coffre -> corbeille Noyau ; corbeille Noyau -> .trash du coffre.
  await fs.rm(path.join(vault, "Travail/Devis signé.md"));
  const removed = await sync.sync("admin", link.id);
  assert.equal(removed.trashed, 1);
  assert.ok(notes.notes.get(created.id).trashedAt);
  await notes.trash("admin", home.id);
  await sync.sync("admin", link.id);
  assert.equal(await exists(vault, "Accueil.md"), false);
  assert.match(await read(vault, ".trash/Accueil.md"), /Ajout depuis Noyau/);
  assert.ok(notes.notes.get(home.id), "rien n'est supprimé définitivement");

  // Aucun fichier temporaire laissé.
  const left = await fs.readdir(path.join(vault, "Travail"));
  assert.deepEqual(left.filter((name) => name.includes(".noyau-")), []);
});

test("coffre de l'ordinateur : contenus demandés, opérations renvoyées, confirmation", async (t) => {
  const { sync, notes } = await setup(t);
  const link = await sync.addLink("alex", { mode: "browser", name: "Portable" });
  await assert.rejects(sync.sync("alex", link.id), /navigateur/);
  const entries = [{ path: "A.md", mtime: 10, size: 9 }, { path: "img.png", mtime: 10, size: PNG.length }];
  const first = await sync.plan("alex", link.id, { entries });
  assert.deepEqual(first.need.sort(), ["A.md"]);
  const second = await sync.plan("alex", link.id, { entries, uploads: [{ path: "A.md", data: Buffer.from("![[img.png") }] });
  assert.deepEqual(second.need, ["A.md"], "taille différente du manifeste : contenu redemandé");
  const body = Buffer.from("![[img.png]]");
  entries[0].size = body.length;
  const third = await sync.plan("alex", link.id, { entries, uploads: [{ path: "A.md", data: body }] });
  assert.deepEqual(third.need, ["img.png"]);
  const done = await sync.plan("alex", link.id, { entries, uploads: [{ path: "img.png", data: PNG }] });
  assert.equal(done.result.created, 1);
  assert.deepEqual(done.ops, []);
  await sync.commit("alex", link.id, { result: done.result });
  const note = byTitle(notes, "A");
  assert.match(note.body, /^!\[img\.png\]\(\/api\/notes\/files\/[0-9a-f]{32}\/img\.png\)$/);

  // Changement Noyau : opération d'écriture renvoyée, à confirmer.
  await notes.update("alex", note.id, { body: `${note.body}\n\nSuite` });
  const push = await sync.plan("alex", link.id, { entries });
  assert.deepEqual(push.ops, [{ type: "write", path: "A.md", text: "![[img.png]]\n\nSuite\n" }]);
  // Écriture jamais appliquée : le fichier n'a pas bougé, l'opération est renvoyée au passage suivant.
  const retry = await sync.plan("alex", link.id, { entries, uploads: [{ path: "A.md", data: body }] });
  assert.equal(retry.ops.length, 1);
  await sync.commit("alex", link.id, { written: [{ path: "A.md", mtime: 20, size: Buffer.byteLength(push.ops[0].text) }], result: retry.result });
  const status = sync.status("alex");
  assert.equal(status.links[0].lastResult.pushed, 1);
  const idle = await sync.plan("alex", link.id, { entries: [{ path: "A.md", mtime: 20, size: Buffer.byteLength(push.ops[0].text) }, entries[1]] });
  assert.deepEqual(idle.ops, []);
  assert.equal(idle.result.unchanged, 1);
  await sync.removeLink("alex", link.id);
  assert.ok(notes.notes.get(note.id), "délier garde les notes");
  assert.equal(sync.status("alex").links.length, 0);
});

test("routes /api/notes-sync/obsidian : statut, liaison, plan multipart et jeton d'API refusé", async (t) => {
  const { default: express } = await import("express");
  const { noteSyncRoutes } = await import("./note-sync-routes.js");
  const { sync, notes, files } = await setup(t);
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") || "alex" }; if (request.get("x-token")) request.apiTokenId = "t"; next(); });
  app.use("/api/notes-sync", noteSyncRoutes({ notes, onenote: {}, obsidian: sync, files }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/notes-sync/obsidian`;
  const status = await (await fetch(url)).json();
  assert.deepEqual(status, { admin: false, links: [] });
  assert.equal((await fetch(url, { headers: { "x-token": "1" } })).status, 403);
  const refused = await fetch(`${url}/links`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "server", path: "/srv" }) });
  assert.equal(refused.status, 403);
  const created = await fetch(`${url}/links`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "browser", name: "Portable" }) });
  assert.equal(created.status, 201);
  const { link } = await created.json();
  const data = Buffer.from("# Titre\n\nTexte");
  const form = (files = []) => {
    const body = new FormData();
    body.append("manifest", JSON.stringify({ entries: [{ path: "Dossier/Note.md", mtime: 5, size: data.length }, { path: "../hors.md", mtime: 1, size: 1 }], attachmentFolder: "/" }));
    for (const file of files) body.append("files", new Blob([file.data]), file.path);
    return body;
  };
  const need = await (await fetch(`${url}/links/${link.id}/plan`, { method: "POST", body: form() })).json();
  assert.deepEqual(need, { need: ["Dossier/Note.md"] });
  const plan = await (await fetch(`${url}/links/${link.id}/plan`, { method: "POST", body: form([{ path: "Dossier/Note.md", data }]) })).json();
  assert.equal(plan.result.created, 1);
  const commit = new FormData();
  commit.append("manifest", JSON.stringify({ written: [], result: plan.result }));
  const after = await (await fetch(`${url}/links/${link.id}/commit`, { method: "POST", body: commit })).json();
  assert.equal(after.links[0].lastResult.created, 1);
  assert.equal(byTitle(notes, "Note").folder, "Dossier");
  assert.equal((await fetch(`${url}/links/${link.id}/sync`, { method: "POST" })).status, 409);
  assert.equal((await fetch(`${url}/links/${link.id}`, { method: "DELETE" })).status, 200);
});

test("coffre serveur : administrateur rétrogradé, plus de synchro ni de surveillance", async (t) => {
  const { sync, roots, vault, admins } = await setup(t);
  await sync.setRoots("admin", [roots]);
  const link = await sync.addLink("admin", { mode: "server", path: vault });
  sync.watchEnabled = true;
  t.after(() => sync.stop());
  sync.watch("admin", sync.link("admin", link.id));
  assert.ok(sync.watchers.has(link.id));
  admins.delete("admin");
  await assert.rejects(sync.sync("admin", link.id), /administrateurs/);
  assert.equal(sync.watchers.has(link.id), false, "surveillance coupée");
  sync.watch("admin", sync.link("admin", link.id));
  assert.equal(sync.watchers.has(link.id), false);
  assert.equal(await sync.tick(), 0);
  sync.start();
  assert.equal(sync.watchers.size, 0, "pas de surveillance au démarrage");
});

test("coffre serveur : aucun dossier créé à travers un lien symbolique sortant", async (t) => {
  const { vault } = await setup(t);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-obsidian-dehors-"));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await fs.symlink(outside, path.join(vault, "Lien"));
  const local = new LocalVault(await fs.realpath(vault));
  await assert.rejects(local.write("Lien/sous/dossier/x.md", "x"), /hors du coffre/);
  assert.deepEqual(await fs.readdir(outside), [], "rien créé hors du coffre");
  await fs.mkdir(path.join(vault, "Interne"));
  await fs.symlink(path.join(vault, "Interne"), path.join(vault, "Raccourci"));
  await local.write("Raccourci/a/b.md", "ok");
  assert.equal(await fs.readFile(path.join(vault, "Interne/a/b.md"), "utf8"), "ok", "lien resté dans le coffre accepté");
  await fs.writeFile(path.join(vault, "fichier"), "x");
  await assert.rejects(local.write("fichier/x.md", "x"), /refusé/);
});
