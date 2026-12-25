// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { memoryAction } from "../../../scripts/agent-memory-cli.mjs";
import { AgentMemoryService } from "../agent-memory.js";
import { ProjectFacts } from "../memory/project-facts.js";
import { agentMemoryRoutes } from "./agent-memory.js";

// Who is calling is decided by the auth layer; here a header stands in for it.
const CALLERS = {
  alex: { profile: { id: "alex" }, rawSessionToken: "s" },
  sam: { profile: { id: "sam" }, rawSessionToken: "s" },
  reader: { profile: { id: "reader" }, rawSessionToken: "s" },
  atlas: { profile: { id: "alex" }, agentSessionId: "noyau-atlas" },
  machine: { profile: { id: "alex" }, masterAuthenticated: true },
};

async function server(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-memory-routes-"));
  const agent = (name, profileId) => ({ agentId: `noyau-${name}`, name, cwd: directory, assistant: "codex", projectId: "project", profileId });
  const sessions = { "noyau-atlas": agent("atlas", "alex"), "noyau-nova": agent("nova", "alex") };
  const store = { get: (id) => sessions[id], all: () => sessions };
  const facts = new ProjectFacts({ root: path.join(directory, "facts") });
  const memory = new AgentMemoryService({ root: path.join(directory, "memory"), claudeRoot: path.join(directory, "none"), store, facts });
  const notices = [];
  const told = [];
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { Object.assign(request, CALLERS[request.headers["x-test-caller"]]); next(); });
  app.use(agentMemoryRoutes({
    facts, memory, store,
    agentCommunication: { resolve: async (target) => ({ id: target, sessionId: target }) },
    projectVisible: () => true, projectWritable: (profileId) => profileId !== "reader", sessionVisible: () => true,
    notifyRequest: async (notice) => { notices.push(notice.key); }, tellAgent: async (id, text) => { told.push([id, text]); },
  }));
  app.use((error, _request, response, _next) => { response.status(error.statusCode || 500).json({ error: error.message, code: error.publicCode }); });
  const listening = await new Promise((resolve) => { const running = app.listen(0, "127.0.0.1", () => resolve(running)); });
  t.after(async () => { listening.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const call = async (caller, method, url, body) => {
    const response = await fetch(`http://127.0.0.1:${listening.address().port}${url}`, { method, headers: { "x-test-caller": caller, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  // The agent's command line, on the same routes.
  const cli = (caller, ...args) => memoryAction({ pathname: "/api/agent-tools/agents/noyau-atlas/memory", action: args[0], args: args.slice(1), api: async (url, { method = "GET", body } = {}) => {
    const result = await call(caller, method, url, body ? JSON.parse(body) : undefined);
    if (result.status >= 400) throw new Error(result.body.error);
    return result.body;
  } });
  return { call, cli, notices, told };
}

const mine = "/api/agent-tools/agents/noyau-atlas/memory";

test("an agent token reaches its own memory and no other agent's", async (t) => {
  const { call } = await server(t);
  assert.equal((await call("atlas", "PUT", `${mine}/work`, { doing: "tests" })).body.work.doing, "tests");
  for (const [method, end] of [["PUT", "work"], ["GET", "search?q=x"], ["GET", "items/note-1"], ["GET", "facts"], ["POST", "facts"]]) {
    assert.equal((await call("atlas", method, `/api/agent-tools/agents/noyau-nova/memory/${end}`, method === "GET" ? undefined : {})).status, 403, `${method} ${end}`);
  }
});

test("someone who only reads the project cannot write its facts, nor another member the agent's work card", async (t) => {
  const { call } = await server(t);
  assert.equal((await call("reader", "POST", `${mine}/facts`, { key: "a.b", text: "x" })).status, 403);
  assert.equal((await call("reader", "GET", `${mine}/facts`)).status, 200);
  assert.equal((await call("sam", "PUT", `${mine}/work`, { doing: "x" })).status, 403);
});

test("an agent asks to lift a constraint, only a signed-in person answers, and the agent is told", async (t) => {
  const { call, cli, notices, told } = await server(t);
  await cli("atlas", "project", "set", "deploy.rule", "Never deploy on Friday", "--kind", "constraint");
  const asked = await cli("atlas", "project", "archive", "deploy.rule");
  assert.match(asked.message, /a person must agree/);
  assert.deepEqual(notices, ["deploy.rule"]);
  assert.match(await cli("atlas", "project", "list"), /Never deploy on Friday \(constraint, current, change waiting for a person\)/);

  const { requests: [request] } = (await call("alex", "GET", "/api/memory-requests?session=noyau-atlas")).body;
  const answer = `/api/memory-requests/noyau-atlas/${request.id}`;
  for (const caller of ["atlas", "machine"]) {
    assert.equal((await call(caller, "GET", "/api/memory-requests?session=noyau-atlas")).status, 403);
    assert.equal((await call(caller, "POST", answer, { isApproved: true, at: request.request.at })).status, 403);
  }
  assert.equal((await call("reader", "POST", answer, { isApproved: true, at: request.request.at })).status, 404);
  assert.equal((await call("alex", "POST", answer, { isApproved: true, at: "another request" })).status, 409);
  assert.equal((await call("alex", "POST", answer, { isApproved: true, at: request.request.at })).body.decided, "approved");
  assert.equal(await cli("atlas", "project", "list"), "No project facts yet.");
  assert.match(told[0][1], /deploy\.rule is archived/);
});

test("the commands cover the work card, the facts, the search and the reading of one item", async (t) => {
  const { cli } = await server(t);
  const saved = await cli("atlas", "project", "set", "release.live", "Version", "0.363", "is", "live", "--kind", "state", "--days", "3");
  assert.match(saved.id, /^f_/);
  assert.match(await cli("atlas", "search", "version", "live"), new RegExp(`${saved.id} · fact release.live · current`));
  assert.match(await cli("atlas", "recall", saved.id), /Version 0\.363 is live/);
  assert.equal((await cli("atlas", "project", "confirm", "release.live")).fact.key, "release.live");
  assert.equal(await cli("atlas", "search", "unicorn"), "Nothing found.");
  await assert.rejects(cli("atlas", "work", "--wrong", "x"), /Unknown option --wrong/);
});
