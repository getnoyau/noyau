// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { enexItems, htmlToMarkdown, markdownItems, parseFrontMatter, readZip, toFrontMatter, writeZip } from "./note-formats.js";
import { exportZip, importItems, itemsFromFiles } from "./note-import.js";
import { NotesService } from "./notes.js";

const file = (filePath, text) => ({ path: filePath, data: Buffer.from(text, "utf8") });

test("html to markdown keeps structure, lists, todos, tables and links", () => {
  const html = `<html><head><title>Plan</title></head><body><h1>Atlas</h1><p>Texte <b>gras</b> et <i>italique</i>, <a href="https://example.org/a">lien</a> &amp; <a href="javascript:alert(1)">piège</a>.</p>
    <ul><li>Un<ul><li>Sous</li></ul></li><li>Deux</li></ul><ol><li>Premier</li></ol>
    <p data-tag="to-do">x</p><ul><li data-tag="to-do:completed">Fait</li><li data-tag="to-do">À faire</li></ul>
    <table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2|3</td></tr></table><pre>code  brut\n  ligne</pre><script>alert(1)</script><br/><img alt="schéma"/></body></html>`;
  const md = htmlToMarkdown(html);
  assert.match(md, /^# Atlas/);
  assert.match(md, /Texte \*\*gras\*\* et \*italique\*, \[lien\]\(https:\/\/example\.org\/a\) & piège\./);
  assert.match(md, /- Un\n {2}- Sous\n- Deux/);
  assert.match(md, /1\. Premier/);
  assert.match(md, /- \[x\] Fait\n- \[ \] À faire/);
  assert.match(md, /\| A \| B \|\n\| --- \| --- \|\n\| 1 \| 2\\\|3 \|/);
  assert.match(md, /```\ncode {2}brut\n {2}ligne\n```/);
  assert.match(md, /\[image : schéma\]/);
  assert.doesNotMatch(md, /alert|javascript/);
});

test("front matter round-trips tags, quotes and dates", () => {
  const front = toFrontMatter({ title: "Plan: v2", tags: ["atlas", "lancement"], created: "2026-11-20T09:00:00.000Z", empty: "" });
  const parsed = parseFrontMatter(`${front}Corps`);
  assert.equal(parsed.data.title, "Plan: v2");
  assert.deepEqual(parsed.data.tags, ["atlas", "lancement"]);
  assert.equal(parsed.body, "\nCorps");
  const dashed = parseFrontMatter("---\ntags:\n  - un\n  - \"deux\"\naliases: []\n---\nTexte");
  assert.deepEqual(dashed.data.tags, ["un", "deux"]);
  assert.equal(dashed.body, "Texte");
  assert.deepEqual(parseFrontMatter("Pas de front matter").data, {});
});

test("obsidian folders become Noyau folders; notion ids and links are cleaned", () => {
  const obsidian = markdownItems([
    { path: "Coffre/Projets/Atlas/Plan.md", text: "---\ntags: [atlas]\ncreated: 2026-11-01\n---\nVoir [[Idées]]" },
    { path: "Coffre/Idées.md", text: "Une idée #produit" },
    { path: "Coffre/.obsidian/workspace.md", text: "ignoré" },
  ], "obsidian");
  assert.equal(obsidian.length, 2);
  assert.deepEqual(obsidian.map((item) => [item.title, item.folder]), [["Plan", "Projets/Atlas"], ["Idées", ""]]);
  assert.deepEqual(obsidian[0].tags, ["atlas"]);
  assert.equal(obsidian[0].createdAt, Date.parse("2026-11-01"));
  assert.equal(obsidian[0].body, "Voir [[Idées]]");

  const notion = markdownItems([
    { path: "Export/Orbit 0123456789abcdef0123456789abcdef/Compte rendu 89abcdef0123456789abcdef01234567.md", text: "# Compte rendu\n\nVoir [Plan](Plan%20fedcba9876543210fedcba9876543210.md) et [site](https://example.org/x.md)" },
    { path: "Export/Plan fedcba9876543210fedcba9876543210.md", text: "# Plan\nCorps" },
  ], "notion");
  assert.equal(notion[0].title, "Compte rendu");
  assert.equal(notion[0].folder, "Orbit");
  assert.equal(notion[0].body, "Voir [[Plan]] et [site](https://example.org/x.md)");
  assert.equal(notion[1].body, "Corps");
});

test("enex notes keep title, tags, dates and ENML content", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><en-export><note><title>Réunion &amp; suivi</title><created>20261120T090000Z</created><updated>20261121T100000Z</updated><tag>équipe</tag><tag>orbit</tag>
    <content><![CDATA[<?xml version="1.0"?><!DOCTYPE en-note SYSTEM "x"><en-note><div>Présents : Alex, Léa</div><div><en-todo checked="true"/>Envoyer le compte rendu</div><en-media type="image/png" hash="abc"/></en-note>]]></content></note>
    <note><title>Deuxième</title><content><![CDATA[<en-note>Simple</en-note>]]></content></note></en-export>`;
  const items = enexItems(xml, "Mes carnets/Orbit.enex");
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Réunion & suivi");
  assert.deepEqual(items[0].tags, ["équipe", "orbit"]);
  assert.equal(items[0].createdAt, Date.UTC(2026, 10, 20, 9));
  assert.equal(items[0].folder, "Orbit");
  assert.match(items[0].body, /Présents : Alex, Léa\n\n\[x\] Envoyer le compte rendu\n\n\[attachment\]/);
  assert.notEqual(items[0].key, items[1].key);
});

test("zip round-trips utf-8 names and rejects garbage", () => {
  const zip = writeZip([{ path: "Notes/Idées.md", data: Buffer.from("é".repeat(5000)) }, { path: "../../evil.md", data: Buffer.from("x") }]);
  const entries = readZip(zip);
  assert.deepEqual(entries.map((entry) => entry.path), ["Notes/Idées.md", "evil.md"]);
  assert.equal(entries[0].data.toString(), "é".repeat(5000));
  assert.throws(() => readZip(Buffer.from("pas un zip")), /Unreadable zip archive/);
});

test("the size limit of an archive counts what is unpacked, not what it declares", () => {
  const big = Buffer.alloc(19 * 1024 * 1024);
  const zip = writeZip(Array.from({ length: 11 }, (_, index) => ({ path: `${index}.md`, data: big })));
  for (let at = zip.indexOf("PK\u0001\u0002"); at >= 0; at = zip.indexOf("PK\u0001\u0002", at + 4)) zip.writeUInt32LE(1, at + 24);
  assert.throws(() => readZip(zip), (error) => error.statusCode === 413);
});

async function service() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-note-import-"));
  let clock = Date.UTC(2026, 10, 26, 9);
  const notes = new NotesService({ dir, now: () => (clock += 1000) });
  await notes.load();
  return notes;
}

test("re-import updates instead of duplicating and never overwrites local edits", async () => {
  const notes = await service();
  const zip = writeZip([{ path: "Coffre/Plan.md", data: Buffer.from("---\ntags: [atlas]\n---\nV1") }, { path: "Coffre/Idées.md", data: Buffer.from("Idée") }]);
  const items = itemsFromFiles("obsidian", [file("coffre.zip", "")].map(() => ({ path: "coffre.zip", data: zip })));
  const first = await importItems(notes, "p-alex", items, { kind: "obsidian" });
  assert.deepEqual([first.created, first.updated, first.unchanged], [2, 0, 0]);
  const again = await importItems(notes, "p-alex", items, { kind: "obsidian" });
  assert.deepEqual([again.created, again.updated, again.unchanged], [0, 0, 2]);

  const v2 = items.map((item) => ({ ...item, body: `${item.body} (v2)` }));
  const plan = notes.list("p-alex").notes.find((note) => note.title === "Plan");
  assert.equal(plan.origin, "obsidian");
  await notes.update("p-alex", plan.id, { body: "Modifiée dans Noyau" });
  const third = await importItems(notes, "p-alex", v2, { kind: "obsidian" });
  assert.equal(third.updated, 1);
  assert.deepEqual(third.conflicts.map((entry) => entry.title), ["Plan"]);
  assert.equal(notes.get("p-alex", plan.id).body, "Modifiée dans Noyau");
  assert.equal(notes.list("p-alex").total, 2);

  assert.equal((await importItems(notes, "p-sam", items, { kind: "obsidian" })).created, 2, "chaque profil a ses propres notes importées");
  await assert.rejects(importItems(notes, "p-sam", items, { kind: "obsidian", notebookId: plan.notebookId }), (error) => error.statusCode === 404);
});

test("export writes one markdown file per readable note, re-importable", async () => {
  const notes = await service();
  await notes.create("p-alex", { title: "Plan / v1", body: "Corps", tags: ["atlas"], folder: "Produit/API" });
  await notes.create("p-alex", { title: "Plan / v1", body: "Autre", folder: "Produit/API" });
  const trashed = await notes.create("p-alex", { title: "Jetée", body: "x" });
  await notes.trash("p-alex", trashed.id);
  await notes.create("p-sam", { title: "Privée de Sam", body: "x" });
  const { count, zip } = await exportZip(notes, "p-alex");
  assert.equal(count, 2);
  const entries = readZip(zip);
  assert.deepEqual(entries.map((entry) => entry.path).sort(), ["Mes notes/Produit/API/Plan v1 (2).md", "Mes notes/Produit/API/Plan v1.md"].sort());
  const items = itemsFromFiles("markdown", [{ path: "export.zip", data: zip }]);
  const plan = items.find((item) => item.body === "Corps");
  assert.equal(plan.title, "Plan / v1");
  assert.deepEqual(plan.tags, ["atlas"]);
});

test("routes: multipart import keeps utf-8 folders, export zips, API tokens are refused", async () => {
  const express = (await import("express")).default;
  const { noteSyncRoutes, oneNoteCallback } = await import("./note-sync-routes.js");
  const notes = await service();
  const onenote = { status: () => ({ connected: false, links: [] }), callback: async ({ state }) => { if (state !== "ok") throw new Error("Demande de connexion expirée"); } };
  const app = express();
  app.use(express.json());
  app.get("/api/oauth/onenote/callback", oneNoteCallback({ onenote }));
  app.use((request, _response, next) => { request.profile = { id: "p-alex" }; if (request.headers["x-token"]) request.apiTokenId = "t-1"; next(); });
  app.use("/api/notes-sync", noteSyncRoutes({ notes, onenote }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const form = new FormData();
    form.append("format", "obsidian");
    form.append("files", new Blob(["---\ntags: [orbit]\n---\nCorps"]), "Coffre/Réunions/Été.md");
    form.append("files", new Blob(["Autre"]), "Coffre/Idées.md");
    form.append("files", new Blob(["binaire"]), "Coffre/image.png");
    const imported = await (await fetch(`${base}/api/notes-sync/import`, { method: "POST", body: form })).json();
    assert.deepEqual([imported.created, imported.total], [2, 2]);
    const summer = notes.list("p-alex").notes.find((note) => note.title === "Été");
    assert.equal(summer.folder, "Réunions");

    const empty = new FormData();
    empty.append("format", "enex");
    empty.append("files", new Blob(["rien"]), "x.enex");
    const refused = await fetch(`${base}/api/notes-sync/import`, { method: "POST", body: empty });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /No note found/);

    const exported = await fetch(`${base}/api/notes-sync/export`);
    assert.equal(exported.headers.get("content-type"), "application/zip");
    assert.equal(exported.headers.get("x-noyau-notes"), "2");
    assert.equal(readZip(Buffer.from(await exported.arrayBuffer())).length, 2);

    assert.equal((await fetch(`${base}/api/notes-sync/export`, { headers: { "x-token": "1" } })).status, 403);
    assert.equal((await fetch(`${base}/api/notes-sync/onenote`, { headers: { "x-token": "1" } })).status, 403);
    const status = await (await fetch(`${base}/api/notes-sync/onenote`)).json();
    assert.equal(status.redirectUri, `${base}/api/oauth/onenote/callback`);

    const ok = await (await fetch(`${base}/api/oauth/onenote/callback?state=ok&code=c`)).text();
    assert.match(ok, /url=\/\?view=notes&amp;onenote=connected/);
    const ko = await (await fetch(`${base}/api/oauth/onenote/callback?state=x`)).text();
    assert.match(ko, /onenote=error&amp;message=Demande%20de%20connexion%20expir/);
  } finally { server.close(); }
});

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 1]);
const pdf = Buffer.from("%PDF-1.4 devis Orbit");

async function withFiles() {
  const notes = await service();
  const { NoteFiles } = await import("./note-files.js");
  const files = new NoteFiles({ dir: path.dirname(notes.notes.file || path.join(os.tmpdir(), "x")), notes });
  await files.load();
  return { notes, files };
}

test("attachments: relative links, obsidian embeds and notion paths become Noyau files, stable on re-import", async () => {
  const vault = [
    file("Coffre/Réunions/Point Orbit.md", "Voir ![[schéma.png|300]] et [[devis.pdf|le devis]].\n![Capture](../pièces/capture%20écran.png \"titre\")\n![[Absente.png]] [web](https://example.org/a.png)"),
    { path: "Coffre/pièces/schéma.png", data: png },
    { path: "Coffre/pièces/capture écran.png", data: png },
    { path: "Coffre/devis.pdf", data: pdf },
    { path: "Coffre/.obsidian/workspace.json", data: Buffer.from("{}") },
  ];
  const [item] = itemsFromFiles("obsidian", vault);
  assert.match(item.body, /^Voir !\[schéma\.png\]\(\/api\/notes\/files\/[0-9a-f]{32}\/sch%C3%A9ma\.png\) et \[le devis\]\(\/api\/notes\/files\/[0-9a-f]{32}\/devis\.pdf\)\./);
  assert.match(item.body, /!\[Capture\]\(\/api\/notes\/files\/[0-9a-f]{32}\/capture%20%C3%A9cran\.png\)/);
  assert.match(item.body, /!\[\[Absente\.png\]\] \[web\]\(https:\/\/example\.org\/a\.png\)/, "introuvable ou externe : inchangé");
  assert.equal(item.files.length, 2, "même contenu, un seul fichier");

  const notion = itemsFromFiles("notion", [file("Export/Plan 0123456789abcdef0123456789abcdef.md", "# Plan\n![](Plan%200123456789abcdef0123456789abcdef/maquette.png)"), { path: "Export/Plan 0123456789abcdef0123456789abcdef/maquette.png", data: png }]);
  assert.match(notion[0].body, /^!\[maquette\.png\]\(\/api\/notes\/files\/[0-9a-f]{32}\/maquette\.png\)$/);

  const { notes, files } = await withFiles();
  assert.equal((await importItems(notes, "p-alex", [item], { kind: "obsidian", files })).created, 1);
  assert.equal((await importItems(notes, "p-alex", itemsFromFiles("obsidian", vault), { kind: "obsidian", files })).unchanged, 1, "réimport identique : rien ne change");
  const id = item.files[0].id;
  assert.deepEqual(await files.read("p-alex", id), png);
  assert.equal(await files.read("p-sam", id), null);
  assert.equal(await files.read("p-alex", "0".repeat(32)), null);
  assert.equal(await files.read("p-alex", "../notes.json"), null);
});

test("enex resources and data URIs become files; unknown hashes keep a marker", () => {
  const b64 = png.toString("base64");
  const md5 = (data) => crypto.createHash("md5").update(data).digest("hex");
  const enex = `<?xml version="1.0"?><en-export><note><title>Croquis</title><created>20261120T090000Z</created>
    <content><![CDATA[<en-note><div>Avant</div><en-media type="image/png" hash="${md5(png)}"/><en-media type="application/pdf" hash="${md5(pdf)}"/><en-media type="image/png" hash="ffff"/><img src="data:image/png;base64,${b64}" alt="collée"/></en-note>]]></content>
    <resource><data encoding="base64">${b64.replace(/(.{4})/g, "$1\n")}</data><mime>image/png</mime></resource>
    <resource><data encoding="base64">${pdf.toString("base64")}</data><mime>application/pdf</mime><resource-attributes><file-name>Devis Orbit.pdf</file-name></resource-attributes></resource>
  </note></en-export>`;
  const [note] = enexItems(enex);
  assert.match(note.body, /^Avant\n\n!\[image\.png\]\(\/api\/notes\/files\/[0-9a-f]{32}\/image\.png\)\[Devis Orbit\.pdf\]\(\/api\/notes\/files\/[0-9a-f]{32}\/Devis%20Orbit\.pdf\)\[attachment\]!\[collée\]/);
  assert.equal(note.files.length, 2);
});

test("export bundles attachments under _fichiers with relative links, and re-imports them", async () => {
  const { notes, files } = await withFiles();
  const id = await files.put(png);
  await notes.create("p-alex", { title: "Plan", folder: "Produit/API", body: `Schéma ![s](/api/notes/files/${id}/sch%C3%A9ma.png)` });
  const { zip, files: count } = await exportZip(notes, "p-alex", null, files);
  assert.equal(count, 1);
  const entries = readZip(zip);
  const asset = entries.find((entry) => entry.path.includes("_fichiers/"));
  assert.equal(asset.path, `Mes notes/_fichiers/${id.slice(0, 8)}-schéma.png`);
  assert.deepEqual(asset.data, png);
  const md = entries.find((entry) => entry.path.endsWith("Plan.md")).data.toString("utf8");
  assert.match(md, new RegExp(`!\\[s\\]\\(\\.\\./\\.\\./_fichiers/${id.slice(0, 8)}-sch%C3%A9ma\\.png\\)`));
  const [again] = itemsFromFiles("obsidian", [{ path: "export.zip", data: zip }]);
  assert.match(again.body, new RegExp(`/api/notes/files/${id}/`));
});

test("note files: orphans are swept after a grace period, the route serves sandboxed with the right type", async () => {
  const { notes, files } = await withFiles();
  const kept = await files.put(png);
  const orphan = await files.put(pdf);
  const note = await notes.create("p-alex", { title: "Image", body: `![a](/api/notes/files/${kept}/a.png) [d](/api/notes/files/${kept}/d.svg)` });
  assert.equal(await files.sweep(), 0, "délai de grâce");
  const old = new Date(Date.now() - 2 * 3600_000);
  await fs.utimes(files.file(orphan), old, old);
  await fs.utimes(files.file(kept), old, old);
  assert.equal(await files.sweep(), 1);
  await assert.rejects(fs.stat(files.file(orphan)));
  await notes.trash("p-alex", note.id);
  assert.ok(await files.read("p-alex", kept), "la corbeille garde ses fichiers");

  const express = (await import("express")).default;
  const { noteFileRoutes } = await import("./note-sync-routes.js");
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.headers["x-profile"] || "p-alex" }; next(); });
  app.use("/api/notes/files", noteFileRoutes({ files }));
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/notes/files/${kept}`;
    const image = await fetch(`${base}/a.png`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.match(image.headers.get("content-security-policy"), /sandbox/);
    assert.equal(image.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    assert.match((await fetch(`${base}/rapport.docx`)).headers.get("content-disposition"), /^attachment; filename\*=UTF-8''rapport\.docx/);
    assert.equal((await fetch(`${base}/a.png`, { headers: { "x-profile": "p-sam" } })).status, 404);
  } finally { server.close(); }
});

test("note files: a revoked reader cannot keep a file by citing its id in a note of its own", async () => {
  const { notes, files } = await withFiles();
  notes.citable = (profileId, body, previous) => files.citable(profileId, body, previous);
  const id = await files.put(png, "p-alex");
  const link = `![x](/api/notes/files/${id}/x.png)`;
  const note = await notes.create("p-alex", { title: "Privé", body: link, sharing: { mode: "users", users: [{ id: "p-sam", access: "read" }] } });
  assert.deepEqual(await files.read("p-sam", id), png, "shared: sam reads it");
  await notes.update("p-alex", note.id, { sharing: { mode: "private" } });
  assert.equal(await files.read("p-sam", id), null);
  await assert.rejects(notes.create("p-sam", { title: "Vol", body: link }), (error) => error.statusCode === 403);
  const own = await notes.create("p-sam", { title: "Mine", body: "rien" });
  await assert.rejects(notes.update("p-sam", own.id, { body: link }), (error) => error.statusCode === 403);
  assert.equal(await files.read("p-sam", id), null);
  // The owner may cite its own file again, and an untouched existing reference stays editable.
  const again = await notes.create("p-alex", { title: "Copie", body: link });
  await notes.update("p-alex", again.id, { body: `${link}\nsuite` });
  await fs.rm(path.dirname(files.dir), { recursive: true, force: true });
});

test("upload from the editor: write access required, readable by the author before save, then by note readers", async () => {
  const { notes, files } = await withFiles();
  const note = await notes.create("p-alex", { title: "Croquis", body: "" });
  const express = (await import("express")).default;
  const { noteFileRoutes } = await import("./note-sync-routes.js");
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.headers["x-profile"] || "p-alex" }; request.apiTokenId = request.headers["x-token"] || null; next(); });
  app.use("/api/notes/files", noteFileRoutes({ files, notes }));
  const server = app.listen(0);
  const send = (noteId, data, name, headers = {}) => {
    const form = new FormData();
    form.append("noteId", noteId);
    form.append("file", new Blob([data]), name);
    return fetch(`http://127.0.0.1:${server.address().port}/api/notes/files`, { method: "POST", body: form, headers });
  };
  try {
    const response = await send(note.id, png, "capture écran.png");
    assert.equal(response.status, 201);
    const sent = await response.json();
    assert.equal(sent.name, "capture écran.png");
    assert.equal(sent.image, true);
    assert.equal(sent.markdown, `![capture écran](/api/notes/files/${sent.id}/capture%20%C3%A9cran.png)`);
    assert.ok(await files.read("p-alex", sent.id), "lisible par l'auteur avant enregistrement");
    assert.equal(await files.read("p-sam", sent.id), null);
    assert.equal((await send(note.id, png, "a.png", { "x-profile": "p-sam" })).status, 404);
    assert.equal((await send(note.id, png, "a.png", { "x-token": "tok" })).status, 403);
    assert.equal((await send("n-absente", png, "a.png")).status, 404);
    assert.equal((await send(note.id, Buffer.alloc(0), "vide.png")).status, 400);
    const doc = await (await send(note.id, pdf, "devis.pdf")).json();
    assert.equal(doc.markdown, `[devis](/api/notes/files/${doc.id}/devis.pdf)`);
  } finally { server.close(); }
});
