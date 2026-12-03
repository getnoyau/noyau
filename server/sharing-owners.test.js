// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { startServer, hasTmux, ATLAS } from "./test-support/real-server.js";

test("owners can manage shares without admin; recipients cannot reshare", { skip: !hasTmux, timeout: 180_000 }, async (t) => {
  const { sam, kim } = await startServer(t);
  const users = { mode: "users", users: [{ id: "kim", access: "write" }] };
  const available = (await sam("GET", "/api/shareable")).data.items;
  assert.equal(available.some((item) => item.kind === "project" && item.key === ATLAS), false);
  assert.equal((await kim("PATCH", `/api/projects/${ATLAS}`, { json: { sharing: users } })).status, 403, "kim reads Atlas, only Alex shares it");
  const note = await sam("POST", "/api/notes", { json: { title: "Test", body: "Test", sharing: users } });
  assert.equal(note.status, 201);
  const noteId = note.data.note.id;
  assert.ok((await sam("GET", "/api/shareable")).data.items.some((item) => item.kind === "note" && item.key === noteId));
  assert.ok((await sam("GET", "/api/shares")).data.byMe.some((x) => x.kind === "note" && x.key === noteId));
  assert.ok((await kim("GET", "/api/shares")).data.withMe.some((x) => x.kind === "note" && x.key === noteId));
  assert.equal((await kim("DELETE", "/api/shares", { json: { kind: "note", key: noteId, userId: "kim" } })).status, 404, "a recipient cannot revoke");
  assert.equal((await kim("PATCH", `/api/notes/${noteId}`, { json: { sharing: { mode: "everyone" } } })).status, 403);
  assert.equal((await sam("PATCH", `/api/notes/${noteId}`, { json: { sharing: { mode: "users", users: [{ id: "kim", access: "read" }] } } })).status, 200);
  assert.equal((await kim("POST", "/api/shares/leave", { json: { kind: "note", key: noteId } })).status, 200);
});
