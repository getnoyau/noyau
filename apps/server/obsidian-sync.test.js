// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NotesService } from "./notes.js";
import { NoteFiles } from "./note-files.js";
import { ObsidianSync } from "./obsidian-sync.js";
import { onTeardown, removeTempDir } from "./test-support/teardown.js";

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const quiet = { error() {}, warn() {} };
let tick = Date.UTC(2026, 10, 28, 9) / 1000;

async function write(root, rel, data) {
  const full = path.join(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
  // Distinct date on each write: the sync compares date + size.
  tick += 10;
  await fs.utimes(full, tick, tick);
}

async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-obsidian-"));
  onTeardown(t, () => removeTempDir(base));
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

test("server vault: import, faithful export, conflicts, rename and trashes", async (t) => {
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

  // Nothing changed: no file rewritten.
  const before = await read(vault, "Accueil.md");
  const idle = await sync.sync("admin", link.id);
  assert.equal(idle.created + idle.updated + idle.pushed, 0);
  assert.equal(await read(vault, "Accueil.md"), before);

  // Noyau -> vault: front matter and unknown fields kept, links rewritten as [[…]].
  await notes.update("admin", home.id, { body: `${home.body}\n\nAjout depuis Noyau.`, tags: ["projet"] });
  const pushed = await sync.sync("admin", link.id);
  assert.equal(pushed.pushed, 1);
  const text = await read(vault, "Accueil.md");
  assert.match(text, /^---\ntags: \[projet\]\naliases:\n {2}- Maison\ncouleur: bleu\n---\n\n# Bienvenue/);
  assert.match(text, /Voir \[\[Réunion\]\] et \[\[Réunion#Décisions\|les décisions\]\], puis \[\[Inconnue\]\]\./);
  assert.match(text, /!\[\[schema\.png\|300\]\]/);
  assert.match(text, /Ajout depuis Noyau\.\n$/);
  assert.equal((await sync.sync("admin", link.id)).pushed, 0, "l'écriture confirmée n'est pas relue comme un changement");

  // Vault -> Noyau: modified file, new note, new attachment in the configured folder.
  await write(vault, "Travail/Réunion.md", "## Décisions\n\nTout validé.\n");
  await write(vault, "Idées/Nouvelle.md", "Lien vers [[Accueil]]");
  const pulled = await sync.sync("admin", link.id);
  assert.equal(pulled.updated, 1);
  assert.equal(pulled.created, 1);
  assert.equal(notes.notes.get(meeting.id).body, "## Décisions\n\nTout validé.");
  assert.equal(byTitle(notes, "Nouvelle").folder, "Idées");
  assert.match(byTitle(notes, "Nouvelle").body, new RegExp(`\\[Accueil\\]\\(\\?note=${home.id}\\)`));

  // Note created in Noyau with an attachment: file written, attachment in « Pièces ».
  const stored = await files.put(Buffer.from("%PDF-1.4 devis"));
  const id = typeof stored === "string" ? stored : stored.id;
  const created = await notes.create("admin", { notebookId: link.notebookId, title: "Devis / 2026", folder: "Travail", body: `Voir [devis.pdf](/api/notes/files/${id}/devis.pdf) et [Réunion](?note=${meeting.id})` });
  await sync.sync("admin", link.id);
  assert.equal(await read(vault, "Travail/Devis 2026.md"), "Voir [[devis.pdf]] et [[Réunion]]\n");
  assert.equal(await read(vault, "Pièces/devis.pdf"), "%PDF-1.4 devis");

  // Conflict: modified on both sides -> Noyau keeps its version, « conflit Noyau » copy in the vault.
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

  // Rename in Noyau = file rename.
  await notes.update("admin", created.id, { title: "Devis signé" });
  await sync.sync("admin", link.id);
  assert.equal(await exists(vault, "Travail/Devis 2026.md"), false);
  assert.equal(await read(vault, "Travail/Devis signé.md"), "Voir [[devis.pdf]] et [[Réunion]]\n");

  // Rename in the vault: the note follows without duplicate.
  await fs.rename(path.join(vault, "Idées/Nouvelle.md"), path.join(vault, "Idées/Renommée.md"));
  const renamed = await sync.sync("admin", link.id);
  assert.equal(renamed.created, 0);
  assert.equal(renamed.trashed, 0);
  const moved = byTitle(notes, "Renommée");
  assert.equal(moved?.folder, "Idées");
  assert.equal(byTitle(notes, "Nouvelle"), undefined);
  assert.equal((await sync.sync("admin", link.id)).updated, 0);

  // Deletions: vault -> Noyau trash; Noyau trash -> vault .trash.
  await fs.rm(path.join(vault, "Travail/Devis signé.md"));
  const removed = await sync.sync("admin", link.id);
  assert.equal(removed.trashed, 1);
  assert.ok(notes.notes.get(created.id).trashedAt);
  await notes.trash("admin", home.id);
  await sync.sync("admin", link.id);
  assert.equal(await exists(vault, "Accueil.md"), false);
  assert.match(await read(vault, ".trash/Accueil.md"), /Ajout depuis Noyau/);
  assert.ok(notes.notes.get(home.id), "rien n'est supprimé définitivement");

  // No temporary file left.
  const left = await fs.readdir(path.join(vault, "Travail"));
  assert.deepEqual(left.filter((name) => name.includes(".noyau-")), []);
});
