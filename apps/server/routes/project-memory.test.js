// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AgentMemoryService } from "../agent-memory.js";
import { FactProposals } from "../memory/fact-proposals.js";
import { saveHandover } from "../memory/handover-store.js";
import { ProjectFacts } from "../memory/project-facts.js";
import { projectMemoryRoutes } from "./project-memory.js";

const CALLERS = {
  alex: { profile: { id: "alex", name: "Alex" }, rawSessionToken: "s" },
  reader: { profile: { id: "reader" }, rawSessionToken: "s" },
  stranger: { profile: { id: "stranger" }, rawSessionToken: "s" },
  atlas: { profile: { id: "alex" }, agentSessionId: "noyau-atlas" },
  machine: { profile: { id: "alex" }, masterAuthenticated: true },
};

async function server(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-project-memory-"));
  const sessions = { "noyau-atlas": { agentId: "noyau-atlas", name: "atlas", cwd: directory, assistant: "claude", projectId: "project", profileId: "alex" } };
  const store = { get: (id) => sessions[id], all: () => sessions };
  const facts = new ProjectFacts({ root: path.join(directory, "facts") });
  const proposals = new FactProposals({ root: path.join(directory, "facts"), facts });
  const memory = new AgentMemoryService({ root: path.join(directory, "memory"), claudeRoot: path.join(directory, "none"), store, facts });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { Object.assign(request, CALLERS[request.headers["x-test-caller"]]); next(); });
  const isKnown = (profileId) => profileId !== "stranger";
  app.use(projectMemoryRoutes({ facts, proposals, memory, store, projectVisible: isKnown, projectWritable: (profileId) => profileId === "alex", sessionVisible: isKnown, previewHandover: async (_id, _metadata, onPart) => { onPart("Last exchange", "Hello"); return "Intro\n\n## Last exchange\nHello"; } }));
  app.use((error, _request, response, _next) => { response.status(error.statusCode || 500).json({ error: error.message }); });
  const listening = await new Promise((resolve) => { const running = app.listen(0, "127.0.0.1", () => resolve(running)); });
  t.after(async () => { listening.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const call = async (caller, method, url, body) => {
    const response = await fetch(`http://127.0.0.1:${listening.address().port}${url}`, { method, headers: { "x-test-caller": caller, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  return { call, facts, proposals, memory, sessions, directory };
}

const BASE = "/api/projects/project/memory";

test("a person reads, adds, edits, pins, archives and restores facts", async (t) => {
  const { call } = await server(t);
  await call("alex", "POST", `${BASE}/facts`, { key: "release.day", kind: "constraint", text: "No release on Friday." });
  // A person changes a constraint at once: nobody else has to agree.
  const first = (await call("alex", "GET", BASE)).body.facts[0];
  await call("alex", "POST", `${BASE}/facts/${first.id}/edit`, { text: "No release at the weekend." });
  let { body } = await call("alex", "GET", BASE);
  assert.deepEqual([body.canEdit, body.facts.map((fact) => fact.text), body.archived.map((fact) => fact.text)], [true, ["No release at the weekend."], ["No release on Friday."]]);
  assert.equal((await call("alex", "POST", `${BASE}/facts/${body.facts[0].id}/pin`, { isPinned: true })).body.fact.isPinned, true);
  await call("alex", "POST", `${BASE}/facts`, { key: "release.day", text: "No release on Sunday.", replaces: body.facts[0].id });
  ({ body } = await call("alex", "GET", BASE));
  assert.equal(body.facts[0].isPinned, true, "a new version keeps its pin");
  await call("alex", "POST", `${BASE}/facts/${body.facts[0].id}/archive`);
  ({ body } = await call("alex", "GET", BASE));
  assert.deepEqual([body.facts.length, body.archived.length], [0, 3]);
});

test("agents, the machine key and strangers are refused; a reader only reads", async (t) => {
  const { call, proposals } = await server(t);
  await proposals.add("project", [{ id: "p_1", key: "a.b", kind: "decision", text: "Private note.", profileId: "alex", source: {} }]);
  for (const caller of ["atlas", "machine"]) {
    assert.equal((await call(caller, "GET", BASE)).status, 403);
    assert.equal((await call(caller, "POST", `${BASE}/proposals/p_1`, { isAccepted: true })).status, 403);
    assert.equal((await call(caller, "GET", "/api/sessions/noyau-atlas/memory-preview")).status, 403);
  }
  assert.equal((await call("stranger", "GET", BASE)).status, 404);
  assert.equal((await call("stranger", "GET", "/api/sessions/noyau-atlas/memory-preview")).status, 404);
  const read = await call("reader", "GET", BASE);
  assert.deepEqual([read.status, read.body.canEdit, read.body.proposals], [200, false, []]);
  assert.equal((await call("reader", "POST", `${BASE}/facts`, { key: "a.b", text: "x" })).status, 403);
  assert.equal((await call("reader", "POST", `${BASE}/proposals/p_1`, { isAccepted: true })).status, 403);
  assert.equal((await call("alex", "POST", `${BASE}/proposals/p_1`, { isAccepted: true })).body.status, "accepted");
});

test("the launch preview is the text the agent gets, and writes nothing", async (t) => {
  const { call, facts, memory, sessions, directory } = await server(t);
  await facts.set("project", { key: "release.day", kind: "constraint", text: "No release on Friday." }, { profileId: "alex", isPerson: true });
  const { body } = await call("alex", "GET", "/api/sessions/noyau-atlas/memory-preview?moment=launch");
  await assert.rejects(fs.access(path.join(directory, "memory")), "the preview created a memory file");
  assert.equal(body.text, (await memory.prepare("noyau-atlas", sessions["noyau-atlas"])).instructions);
  assert.equal(body.parts[0].title, "Noyau rules and tools");
  assert.ok(body.parts.some((part) => part.title === "Project facts" && part.text.includes("No release on Friday.")));
  const sum = body.parts.reduce((total, part) => total + part.tokens, body.aroundTokens);
  assert.ok(Math.abs(sum - body.tokens) <= body.parts.length, `${sum} for ${body.tokens}`);
  assert.match((await call("alex", "GET", "/api/sessions/noyau-atlas/memory-preview?moment=refresh")).body.text, /^\[noyau:memory\] Your conversation was just compacted/);
  assert.equal((await call("alex", "GET", "/api/sessions/noyau-atlas/memory-preview?moment=handover")).body.parts[0].text, "Hello");
  assert.equal((await call("alex", "GET", "/api/sessions/noyau-atlas/memory-preview?moment=other")).status, 400);
});

test("the content of a switch shows what was sent and what was left aside", async (t) => {
  const { call, memory, sessions } = await server(t);
  const message = (n) => ({ n, direction: n % 2 ? "in" : "out", kind: null, from: null, at: null, final: true, text: `Message ${n}` });
  await saveHandover(memory.location("noyau-atlas", sessions["noyau-atlas"]).directory, { id: "abc123", at: "2026-12-25T10:00:00Z", prompt: "What was sent", messages: [1, 2, 3].map(message), included: [1, 3], shortened: [] });
  const { body } = await call("alex", "GET", "/api/sessions/noyau-atlas/handovers/abc123");
  assert.deepEqual([body.prompt, body.omitted.map((item) => item.text)], ["What was sent", ["Message 2"]]);
  assert.equal((await call("alex", "GET", "/api/sessions/noyau-atlas/handovers/ffffff")).status, 404);
  assert.equal((await call("alex", "GET", "/api/sessions/noyau-atlas/handovers/..%2F..")).status, 404);
  assert.equal((await call("atlas", "GET", "/api/sessions/noyau-atlas/handovers/abc123")).status, 403);
});

test("replacing an active fact needs its id: new fact, accepted proposal and restored fact", async (t) => {
  const { call, proposals } = await server(t);
  const active = async () => (await call("alex", "GET", BASE)).body.facts;
  await call("alex", "POST", `${BASE}/facts`, { key: "release.day", kind: "constraint", text: "Never on Friday." });
  const [rule] = await active();
  await proposals.add("project", [{ id: "p_1", key: "release.day", kind: "decision", text: "Old idea.", profileId: "alex", source: {} }]);
  for (const [url, body] of [[`${BASE}/facts`, { key: "release.day", text: "Another idea." }], [`${BASE}/proposals/p_1`, { isAccepted: true }], [`${BASE}/proposals/p_1`, { isAccepted: true, replaces: "f_00000000" }]]) {
    assert.equal((await call("alex", "POST", url, body)).status, 409, `${url} ${JSON.stringify(body)}`);
    assert.deepEqual((await active()).map((fact) => fact.id), [rule.id]);
  }
  assert.equal((await call("alex", "GET", BASE)).body.proposals.length, 1, "a refused acceptance leaves the proposal to be answered");
  assert.equal((await call("alex", "POST", `${BASE}/proposals/p_1`, { isAccepted: true, replaces: rule.id })).status, 200);
  const [idea] = await active();
  assert.equal(idea.text, "Old idea.");
  assert.equal((await call("alex", "POST", `${BASE}/facts/${rule.id}/restore`, {})).status, 409);
  assert.equal((await call("alex", "POST", `${BASE}/facts/${rule.id}/restore`, { replaces: idea.id })).status, 200);
  assert.deepEqual((await active()).map((fact) => [fact.kind, fact.text]), [["constraint", "Never on Friday."]]);
  // The fact named was replaced meanwhile: nothing is created in its place.
  assert.equal((await call("alex", "POST", `${BASE}/facts`, { key: "other.subject", text: "New.", replaces: rule.id })).status, 409);
});

test("agents cannot edit or restore a fact here", async (t) => {
  const { call } = await server(t);
  const { body } = await call("alex", "POST", `${BASE}/facts`, { key: "release.day", text: "Friday." });
  for (const caller of ["atlas", "machine", "reader"]) for (const action of ["edit", "restore"]) {
    assert.equal((await call(caller, "POST", `${BASE}/facts/${body.fact.id}/${action}`, { text: "x" })).status, 403);
  }
});

test("an accepted proposal stays until a person agrees: an agent only asks to replace or archive it", async (t) => {
  const { call, facts, proposals } = await server(t);
  await proposals.add("project", [{ id: "p_1", key: "mail.tone", kind: "decision", text: "Short e-mails.", profileId: "alex", source: {} }]);
  const { fact } = (await call("alex", "POST", `${BASE}/proposals/p_1`, { isAccepted: true })).body;
  const atlas = { profileId: "alex", agentId: "noyau-atlas", name: "atlas" };
  assert.equal((await facts.archive("project", fact.id, atlas)).request.action, "archive");
  assert.equal((await facts.set("project", { key: "mail.tone", text: "Long e-mails." }, atlas)).request.action, "replace");
  const [shown] = (await call("alex", "GET", BASE)).body.facts;
  assert.deepEqual([shown.id, shown.text, shown.request.text], [fact.id, "Short e-mails.", "Long e-mails."]);
});

test("a fact confirmed with Still true is the person's: an agent only asks to change it", async (t) => {
  const { call, facts } = await server(t);
  const atlas = { profileId: "alex", agentId: "noyau-atlas", name: "atlas" };
  const { fact } = await facts.set("project", { key: "backups.when", text: "Backups run at night." }, atlas);
  assert.equal((await call("alex", "POST", `${BASE}/facts/${fact.id}/confirm`)).body.fact.source.approvedBy, "alex");
  assert.equal((await facts.set("project", { key: "backups.when", text: "Backups run at noon." }, atlas)).request.action, "replace");
  assert.equal((await facts.archive("project", fact.id, atlas)).request.action, "archive");
});
