// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { apiTokenAllows } from "./api-tokens.js";
import { NotesService } from "./notes.js";

// alex owns Atlas; Orbit is shared (visible to all); sam and kim are other profiles.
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
