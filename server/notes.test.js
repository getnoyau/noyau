// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { apiTokenAllows } from "./api-tokens.js";
import { cleanFolder, cleanTags, extractLinks, fold, inlineTags, NotesService, noteTitle, parseQuery, snippet } from "./notes.js";
import { notesRoutes } from "./notes-routes.js";

// alex possède Atlas ; Orbit est partagé (visible de tous) ; sam et kim sont d'autres profils.
const PROJECTS = { atlas: { name: "Atlas", ownerId: "alex", shared: false }, orbit: { name: "Orbit", ownerId: "alex", shared: true } };
const projectAccess = (profileId, projectId) => {
  const project = PROJECTS[projectId];
  if (!project) return null;
  return project.ownerId === profileId ? "owner" : project.shared ? "write" : null;
};

async function service() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-notes-"));
  let clock = Date.parse("2026-11-26T10:00:00Z");
  const notes = new NotesService({ dir, projectAccess, projectInfo: (id) => PROJECTS[id] || null, knownProfile: (id) => ["alex", "sam", "kim"].includes(id), now: () => (clock += 1000) });
  await notes.load();
  return { notes, dir };
}

const code = (status) => (error) => error.statusCode === status;

test("helpers: tags, folders, titles, folded search and internal links", () => {
  assert.deepEqual(cleanTags("#Idée, idee, , réunion"), ["Idée", "réunion"]);
  assert.equal(cleanFolder(" Réunions / ../ 2026 /"), "Réunions/2026");
  assert.equal(noteTitle("", "\n\n## Plan de lancement\nsuite"), "Plan de lancement");
  assert.equal(noteTitle("", "- [ ] Appeler Alex"), "Appeler Alex");
  assert.equal(fold("Été ÇA"), "ete ca");
  assert.deepEqual(parseQuery('"plan b" tag:atlas -brouillon lancement'), { terms: ["plan b", "lancement"], excluded: ["brouillon"], tags: ["atlas"] });
  assert.deepEqual(extractLinks("[fil](?session=s-1) [t](/?todo=todo-9#x) [n](https://noyau.local:4243/?note=note-a) [ext](https://example.com/?session=nope2) [x](?view=todos)"),
    { sessions: ["s-1", "nope2"], todos: ["todo-9"], notes: ["note-a"] });
  assert.match(snippet(`${"x ".repeat(200)}Le mot clé Orbit arrive tard`, ["orbit"]), /^….*Orbit/);
});

test("a personal note is private; an admin or other profile gets 404, never the content", async () => {
  const { notes } = await service();
  const note = await notes.create("alex", { body: "# Secret\nrien à voir" });
  assert.equal(note.title, "Secret");
  assert.equal(notes.list("alex").notes.length, 1);
  assert.equal(notes.list("sam").notes.length, 0);
  assert.throws(() => notes.get("sam", note.id), code(404));
  await assert.rejects(notes.update("sam", note.id, { body: "x" }), code(404));
});

test("note sharing: users get read or write, everyone mode, 403 on read-only write", async () => {
  const { notes } = await service();
  const note = await notes.create("alex", { title: "Plan", body: "v1", sharing: { mode: "users", users: [{ id: "sam", access: "read" }, { id: "ghost", access: "write" }, { id: "alex", access: "write" }] } });
  assert.deepEqual(note.sharing, { mode: "users", users: [{ id: "sam", access: "read" }] });
  assert.equal(notes.get("sam", note.id).access, "read");
  assert.equal(notes.get("sam", note.id).sharing.users, undefined, "only the owner sees who it is shared with");
  await assert.rejects(notes.update("sam", note.id, { body: "v2" }), code(403));
  await assert.rejects(notes.update("sam", note.id, { sharing: { mode: "everyone" } }), code(403));
  assert.throws(() => notes.get("kim", note.id), code(404));
  await notes.update("alex", note.id, { sharing: { mode: "everyone", access: "write" } });
  assert.equal((await notes.update("kim", note.id, { body: "v3" })).body, "v3");
  assert.equal((await notes.update("sam", note.id, { pinned: true })).pinned, true);
  assert.equal(notes.get("alex", note.id).pinned, false, "pins are per person");
});

test("common notebooks share every note inside; personal notebook cannot be shared", async () => {
  const { notes } = await service();
  const common = await notes.createNotebook("alex", { name: "Équipe", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } });
  const note = await notes.create("sam", { notebookId: common.id, body: "Idées du lundi" });
  assert.equal(notes.get("alex", note.id).access, "owner", "notebook owner keeps full rights");
  assert.equal(notes.list("kim").notes.length, 0);
  const personal = await notes.ensurePersonal("alex");
  await assert.rejects(notes.updateNotebook("alex", personal.id, { sharing: { mode: "everyone" } }), code(400));
  await assert.rejects(notes.updateNotebook("sam", common.id, { sharing: { mode: "everyone" } }), code(403));
  await assert.rejects(notes.removeNotebook("sam", common.id), code(403));
  const removed = await notes.removeNotebook("alex", common.id);
  assert.equal(removed.trashed, 1);
  assert.equal(notes.list("sam", { trash: true }).notes.length, 1, "notes land in their author's trash");
});

test("project notebooks follow project rights; one notebook per project", async () => {
  const { notes } = await service();
  const a = await notes.create("alex", { projectId: "atlas", body: "Architecture Atlas" });
  await assert.rejects(notes.create("sam", { projectId: "atlas", body: "x" }), code(404));
  const o = await notes.create("sam", { projectId: "orbit", body: "Orbit : décisions" });
  const again = await notes.create("alex", { projectId: "orbit", body: "Orbit : suite" });
  assert.equal(o.notebookId, again.notebookId);
  assert.equal(notes.listNotebooks("sam").find((notebook) => notebook.projectId === "orbit").name, "Orbit");
  assert.throws(() => notes.get("sam", a.id), code(404));
  assert.deepEqual(notes.list("alex", { project: "orbit" }).notes.map((note) => note.id).sort(), [o.id, again.id].sort());
});

test("agent access (API token) is limited to project notebooks", async () => {
  const { notes } = await service();
  const personal = await notes.create("alex", { body: "Journal privé" });
  const project = await notes.create("alex", { projectId: "atlas", body: "Atlas : API" });
  const agent = { agentOnly: true, via: "Agent · ci" };
  assert.deepEqual(notes.list("alex", {}, agent).notes.map((note) => note.id), [project.id]);
  assert.throws(() => notes.get("alex", personal.id, agent), code(404));
  await assert.rejects(notes.create("alex", { body: "x" }, agent), code(400));
  await assert.rejects(notes.create("alex", { notebookId: personal.notebookId, body: "x" }, agent), code(404));
  const written = await notes.create("alex", { projectId: "atlas", body: "Rapport de l'agent" }, agent);
  assert.equal(written.via, "Agent · ci");
  assert.equal(notes.listNotebooks("alex", agent).every((notebook) => notebook.projectId), true);
});

test("search: accents, phrase, tag, exclusion, title first, pinned first; filters by folder and link", async () => {
  const { notes } = await service();
  const a = await notes.create("alex", { title: "Été 2026", body: "Préparer le lancement d'Orbit", tags: ["orbit"], folder: "Projets/Orbit" });
  const b = await notes.create("alex", { title: "Lancement", body: "Plan B pour l'été. Voir [le fil](?session=s-42) et [la tâche](?todo=todo-7)", folder: "Projets" });
  await notes.create("alex", { title: "Brouillon", body: "lancement brouillon" });
  assert.deepEqual(notes.list("alex", { q: "ete" }).notes.map((note) => note.id), [a.id, b.id]);
  assert.deepEqual(notes.list("alex", { q: "lancement -brouillon" }).notes.map((note) => note.id), [b.id, a.id]);
  assert.deepEqual(notes.list("alex", { q: '"plan b"' }).notes.map((note) => note.id), [b.id]);
  assert.deepEqual(notes.list("alex", { q: "tag:orbit" }).notes.map((note) => note.id), [a.id]);
  assert.deepEqual(notes.list("alex", { folder: "Projets" }).notes.length, 2);
  assert.deepEqual(notes.list("alex", { folder: "Projets/Orbit" }).notes.map((note) => note.id), [a.id]);
  assert.deepEqual(notes.list("alex", { link: "s-42" }).notes.map((note) => note.id), [b.id]);
  assert.deepEqual(notes.list("alex").folders, ["Projets", "Projets/Orbit"]);
  await notes.update("alex", a.id, { pinned: true });
  assert.equal(notes.list("alex").notes[0].id, a.id);
  assert.equal(notes.list("alex", { q: "session" }).total, 0, "link URLs are not searchable text");
});

test("backlinks, conflicts (409 with current), trash, restore and purge", async () => {
  const { notes } = await service();
  const target = await notes.create("alex", { title: "Cible", body: "x" });
  const source = await notes.create("alex", { title: "Source", body: `Voir [Cible](?note=${target.id})` });
  assert.deepEqual(notes.get("alex", target.id).backlinks, [{ id: source.id, title: "Source" }]);
  const stale = target.updatedAt;
  await notes.update("alex", target.id, { body: "y", baseUpdatedAt: stale });
  await assert.rejects(notes.update("alex", target.id, { body: "z", baseUpdatedAt: stale }), (error) => error.statusCode === 409 && error.current.body === "y");
  await notes.trash("alex", target.id);
  assert.equal(notes.list("alex").notes.some((note) => note.id === target.id), false);
  assert.equal(notes.list("alex").trashCount, 1);
  await assert.rejects(notes.purge("alex", source.id), code(400));
  await notes.restore("alex", target.id);
  await notes.trash("alex", target.id);
  await notes.purge("alex", target.id);
  assert.throws(() => notes.get("alex", target.id), code(404));
});

test("a writer may trash a shared note, only its owner purges it", async () => {
  const { notes } = await service();
  const shared = await notes.create("alex", { body: "à deux", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } });
  await notes.trash("sam", shared.id);
  await assert.rejects(notes.purge("sam", shared.id), code(403));
  await notes.purge("alex", shared.id);
  assert.throws(() => notes.get("alex", shared.id), code(404));
});

test("persistence (0600), trash expiry after 30 days and profile removal", async () => {
  const { notes, dir } = await service();
  const kept = await notes.create("alex", { body: "garde", sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } });
  const old = await notes.create("alex", { body: "vieux" });
  await notes.trash("alex", old.id);
  const stat = await fs.stat(path.join(dir, "notes.json"));
  assert.equal(stat.mode & 0o777, 0o600);
  const later = new NotesService({ dir, projectAccess, projectInfo: (id) => PROJECTS[id] || null, now: () => Date.parse("2027-01-30T00:00:00Z") });
  await later.load();
  assert.equal(later.notes.get(old.id), null);
  assert.ok(later.notes.get(kept.id));
  await notes.create("sam", { body: "à sam" });
  await notes.removeProfile("sam");
  assert.equal(notes.list("alex").notes.find((note) => note.id === kept.id) && notes.get("alex", kept.id).sharing.mode, "private");
  assert.equal(Object.values(notes.notes.all()).some((note) => note.ownerId === "sam"), false);
});

test("token allowlist: read lists notes, agents write notes, nothing else", () => {
  const allows = (method, url, scope) => apiTokenAllows({ method, url, scope });
  assert.equal(allows("GET", "/api/notes?q=x", "read"), true);
  assert.equal(allows("GET", "/api/notes/note-1", "read"), true);
  assert.equal(allows("POST", "/api/notes", "read"), false);
  assert.equal(allows("POST", "/api/notes", "agents"), true);
  assert.equal(allows("PATCH", "/api/notes/note-1", "agents"), true);
  assert.equal(allows("DELETE", "/api/notes/note-1", "full"), false);
  assert.equal(allows("POST", "/api/notes/notebooks", "full"), false);
  assert.equal(allows("POST", "/api/notes/note-1/restore", "full"), false);
});

test("HTTP routes: 404/403 codes, token limits, 409 body", async () => {
  const { notes } = await service();
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-profile") };
    if (request.get("x-token")) { request.apiTokenId = "tok"; request.apiTokenName = "ci"; }
    next();
  });
  app.use("/api/notes", notesRoutes({ notes }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/notes`;
  const call = async (method, url, { profile = "alex", token = false, body } = {}) => {
    const response = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-profile": profile, ...(token ? { "x-token": "1" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  try {
    const created = await call("POST", "", { body: { body: "Note privée", sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } } });
    assert.equal(created.status, 201);
    const id = created.body.note.id;
    assert.equal((await call("GET", `/${id}`, { profile: "kim" })).status, 404);
    assert.equal((await call("PATCH", `/${id}`, { profile: "sam", body: { body: "x" } })).status, 403);
    assert.equal((await call("GET", `/${id}`, { token: true })).status, 404);
    assert.equal((await call("POST", "/notebooks", { token: true, body: { name: "x" } })).status, 403);
    const agentNote = await call("POST", "", { token: true, body: { projectId: "atlas", body: "Synthèse", sharing: { mode: "everyone" } } });
    assert.equal(agentNote.status, 201);
    assert.equal(agentNote.body.note.sharing.mode, "private", "a token cannot share");
    assert.equal(agentNote.body.note.via, "Agent · ci");
    const listed = await call("GET", "?q=synthese", { token: true });
    assert.deepEqual(listed.body.notes.map((note) => note.id), [agentNote.body.note.id]);
    const stale = await call("PATCH", `/${id}`, { body: { body: "v2", baseUpdatedAt: 1 } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.current.body, "Note privée");
  } finally {
    server.close();
  }
});

test("#tags du texte : filtres et facettes, hors code, titres et liens", async (t) => {
  assert.deepEqual(inlineTags("Voir #projet/orbit et #Urgent, pas #2026 ni a#b\n# Titre\n`#code`\n```\n#bloc\n```\n[x](?note=n#section) (#entre)"), ["projet/orbit", "Urgent", "entre"]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-notes-tags-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const notes = new NotesService({ dir });
  await notes.load();
  await notes.create("alex", { title: "A", body: "Texte #urgent", tags: ["projet"] });
  await notes.create("alex", { title: "B", body: "Rien" });
  const listed = notes.list("alex", { tag: "urgent" });
  assert.deepEqual(listed.notes.map((note) => note.title), ["A"]);
  assert.deepEqual(notes.list("alex", { q: "#urgent" }).notes.map((note) => note.title), ["A"]);
  assert.deepEqual(notes.list("alex").tags, [{ name: "projet", count: 1 }, { name: "urgent", count: 1 }]);
});

test("offline bundle: readable notes with body, incremental since, ids for pruning, private notes excluded", async () => {
  const { notes } = await service();
  const first = await notes.create("alex", { body: "# Train\nà relire" });
  await notes.create("sam", { body: "privé sam" });
  const full = notes.offlineBundle("alex");
  assert.deepEqual(full.notes.map((note) => [note.id, note.body]), [[first.id, "# Train\nà relire"]]);
  assert.deepEqual(full.ids, [first.id]);
  assert.ok(full.notebooks.length >= 1);
  const second = await notes.create("alex", { body: "nouvelle" });
  const delta = notes.offlineBundle("alex", { since: full.until });
  assert.deepEqual(delta.notes.map((note) => note.id), [second.id]);
  assert.equal(delta.ids.length, 2);
  assert.equal(notes.offlineBundle("sam").notes.some((note) => note.id === first.id), false);
});
