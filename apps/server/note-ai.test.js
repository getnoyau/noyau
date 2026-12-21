// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { cleanAiBody, rewriteNote } from "./note-ai.js";
import { NotesService } from "./notes.js";
import { notesRoutes } from "./notes-routes.js";

const reply = (content, ok = true) => async () => ({ ok, json: async () => ({ choices: [{ message: { content } }] }) });

test("cleanAiBody drops a wrapping markdown fence but keeps inner code blocks", () => {
  assert.equal(cleanAiBody("```markdown\n- [ ] Lait\n- [ ] Pain\n```"), "- [ ] Lait\n- [ ] Pain");
  assert.equal(cleanAiBody("Intro\n\n```js\nx()\n```"), "Intro\n\n```js\nx()\n```");
});

test("rewriteNote sends the instruction and the note, and fails clearly", async () => {
  let sent;
  let caller;
  const result = await rewriteNote({ prompt: "Mets tout en checklist", title: "Courses", body: "lait, pain", fetchImpl: async (_url, init) => { caller = init.headers["x-llm-client"]; sent = JSON.parse(init.body); return reply("- [ ] lait\n- [ ] pain")(); } });
  assert.deepEqual(result, { body: "- [ ] lait\n- [ ] pain" });
  assert.equal(caller, "noyau/notes", "the proxy's usage figures name the caller");
  assert.match(sent.messages[1].content, /Mets tout en checklist[\s\S]*<note>\nlait, pain\n<\/note>/);
  await assert.rejects(rewriteNote({ prompt: " ", body: "x", fetchImpl: reply("x") }), (error) => error.statusCode === 400);
  await assert.rejects(rewriteNote({ prompt: "x", body: "x", fetchImpl: async () => { throw new Error("down"); } }), (error) => error.statusCode === 503);
  await assert.rejects(rewriteNote({ prompt: "x", body: "x", fetchImpl: reply("   ") }), (error) => error.statusCode === 502);
});

test("POST /api/notes/:id/ai: writers only, never through an agent token, nothing saved", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-note-ai-"));
  const server = { close() {} };
  try {
    const notes = new NotesService({ dir, projectAccess: () => null, projectInfo: () => null, knownProfile: (id) => ["alex", "sam", "kim"].includes(id) });
    await notes.load();
    const app = express();
    app.use(express.json());
    app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; if (request.get("x-token")) request.apiTokenId = "tok"; next(); });
    let seen;
    app.use("/api/notes", notesRoutes({ notes, rewrite: async (input) => { seen = input; return { body: input.body.toUpperCase() }; } }));
    const listening = app.listen(0);
    server.close = () => listening.close();
    const base = `http://127.0.0.1:${listening.address().port}/api/notes`;
    const call = async (url, { profile = "alex", token = false, body } = {}) => {
      const response = await fetch(base + url, { method: "POST", headers: { "content-type": "application/json", "x-profile": profile, ...(token ? { "x-token": "1" } : {}) }, body: JSON.stringify(body || {}) });
      return { status: response.status, body: await response.json() };
    };
    const note = await notes.create("alex", { title: "Plan", body: "saved", sharing: { mode: "users", users: [{ id: "sam", access: "read" }] } });
    const ok = await call(`/${note.id}/ai`, { body: { prompt: "Majuscules", body: "draft not saved yet" } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.body, "DRAFT NOT SAVED YET");
    assert.equal(seen.title, "Plan");
    assert.equal(notes.get("alex", note.id).body, "saved", "the route never writes the note");
    assert.equal((await call(`/${note.id}/ai`, { profile: "sam", body: { prompt: "x" } })).status, 403, "read-only share");
    assert.equal((await call(`/${note.id}/ai`, { profile: "kim", body: { prompt: "x" } })).status, 404, "not shared");
    assert.equal((await call(`/${note.id}/ai`, { token: true, body: { prompt: "x" } })).status, 403, "agent token");
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
