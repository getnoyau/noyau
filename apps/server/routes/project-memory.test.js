// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { AgentMemoryService } from "../agent-memory.js";
import { FactProposals } from "../memory/fact-proposals.js";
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
