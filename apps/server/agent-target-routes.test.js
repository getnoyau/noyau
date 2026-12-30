// SPDX-License-Identifier: AGPL-3.0-only
// The real command line against the real routes: which agent a name reaches when two projects have the same one.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import { AgentCommunicationService } from "./agent-tools.js";
import { agentToolRoutes } from "./routes/agent-tools.js";

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/noyau-agent.mjs");
const PROJECTS = { atlas: { name: "Atlas" }, octave: { name: "Octave" } };

// agentEnv: what Noyau gives an agent's terminal; empty for a timer or a script outside any agent.
async function startNoyau(t, { directory, sessions, agentEnv = {}, cwd = directory }) {
  await fs.writeFile(path.join(directory, "sessions.json"), JSON.stringify(sessions));
  const sent = [], killed = [];
  const tmux = {
    async list() { return Object.keys(sessions).map((id) => ({ id, managed: true, profileId: "alex", assistant: "claude", activityAt: sessions[id].projectId === "octave" ? "2026-12-22T19:00:00Z" : "2026-12-22T10:00:00Z" })); },
    async captureVisible() { return ""; },
    async submit(id, text) { sent.push({ id, text }); },
    async kill(id) { killed.push(id); },
  };
  const store = { get: (id) => sessions[id], all: () => sessions };
  const agentCommunication = new AgentCommunicationService({ tmux, store, projects: { get: (id) => PROJECTS[id], all: () => PROJECTS } });
  agentCommunication.closeAgent = (id) => tmux.kill(id);
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "alex" }; request.agentSessionId = request.get("authorization")?.replace("Bearer ", "") || null; next(); });
  app.use(agentToolRoutes({ agentCommunication, store, tmux, sessionOwned: (profileId, id) => sessions[id]?.profileId === profileId }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const started = app.listen(0, "127.0.0.1", () => resolve(started)); });
  t.after(() => server.close());

  const env = { PATH: process.env.PATH, HOME: directory, NOYAU_DATA_DIR: directory, ...agentEnv, NOYAU_API_URL: `http://127.0.0.1:${server.address().port}` };
  const run = (...args) => new Promise((resolve) => { execFile(process.execPath, [script, ...args], { cwd, env }, (error, stdout, stderr) => resolve({ code: error?.code || 0, stdout, stderr })); });
  return { run, sent, killed };
}

async function temporaryDirectory(t) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-agent-target-")));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test("noyau-agent and its routes never reach a namesake of another project", async (t) => {
  const directory = await temporaryDirectory(t);
  const sessions = {
    "noyau-agent-a1": { name: "Coordinator", projectId: "atlas", profileId: "alex" },
    "noyau-agent-a2": { name: "Social", projectId: "atlas", profileId: "alex" },
    "noyau-agent-o1": { name: "Social", projectId: "octave", profileId: "alex" },
    "noyau-agent-o2": { name: "Solo", projectId: "octave", profileId: "alex" },
  };
  const { run, sent, killed } = await startNoyau(t, { directory, sessions, agentEnv: { NOYAU_AGENT_TOKEN: "noyau-agent-a1", NOYAU_SESSION_ID: "noyau-agent-a1" } });

  const own = await run("send", "Social", "Redo the --project banner");
  assert.equal(own.code, 0, own.stderr);
  assert.deepEqual(sent.splice(0), [{ id: "noyau-agent-a2", text: "[Message inter-agent de « Coordinator (Projet Atlas) »]:\nRedo the --project banner" }]);

  const refused = await run("send", "Solo", "Redo the banner");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /only in another one: "Solo" \(project Octave, ID noyau-agent-o2\)/);
  assert.equal((await run("stop", "Solo")).code, 1);
  assert.match((await run("model", "Solo", "opus")).stderr, /only in another one/);
  assert.match((await run("wait", "Solo")).stderr, /only in another one/);
  assert.deepEqual([sent, killed], [[], []]);

  const chosen = await run("send", "Social", "--project", "Octave", "Redo the banner");
  assert.equal(chosen.code, 0, chosen.stderr);
  assert.match(chosen.stderr, /Sent to another project: "Social" works on project Octave/);
  assert.equal(sent[0].id, "noyau-agent-o1");
  assert.match(sent[0].text, /\(Projet Atlas\) »\]:\n\[Noyau: this sender works on ANOTHER project/);
  assert.equal(JSON.parse((await run("read", "Solo", "--project", "octave")).stdout).agent.id, "noyau-agent-o2");
  assert.equal((await run("stop", "noyau-agent-o2")).code, 0, "an exact ID always wins");
  assert.deepEqual(killed, ["noyau-agent-o2"]);
});

test("a script without a session writes to the agent of its folder, under its own name", async (t) => {
  const directory = await temporaryDirectory(t);
  const repository = path.join(directory, "atlas"), cwd = path.join(repository, "jobs");
  await fs.mkdir(cwd, { recursive: true });
  const sessions = {
    "noyau-agent-a1": { name: "Manager", projectId: "atlas", profileId: "alex", cwd: repository },
    "noyau-agent-o1": { name: "Manager", projectId: "octave", profileId: "alex", cwd: path.join(directory, "octave") },
    "noyau-agent-o2": { name: "Solo", projectId: "octave", profileId: "alex", cwd: path.join(directory, "octave") },
  };
  const { run, sent } = await startNoyau(t, { directory, sessions, cwd });
  const text = `[Message inter-agent de « a script in ${cwd} »]:\nReport ready`;

  const byId = await run("send", "noyau-agent-a1", "Report ready");
  assert.equal(byId.code, 0, byId.stderr);
  const byName = await run("send", "Manager", "Report ready");
  assert.equal(byName.code, 0, byName.stderr);
  assert.deepEqual(sent.splice(0), [{ id: "noyau-agent-a1", text }, { id: "noyau-agent-a1", text }], "the namesake of the folder's project");

  const refused = await run("send", "Solo", "Report ready");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /"Solo" \(project Octave, ID noyau-agent-o2\)/);
  assert.deepEqual(sent, []);
  assert.equal((await run("send", "Solo", "--project", "Octave", "Report ready")).code, 0);
  assert.deepEqual(sent, [{ id: "noyau-agent-o2", text }]);
});

test("an agent that names its session still cannot write to itself", async (t) => {
  const directory = await temporaryDirectory(t);
  const sessions = { "noyau-agent-a1": { name: "Manager", projectId: "atlas", profileId: "alex", cwd: directory } };
  const { run, sent } = await startNoyau(t, { directory, sessions, agentEnv: { NOYAU_AGENT_TOKEN: "noyau-agent-a1", NOYAU_SESSION_ID: "noyau-agent-a1" } });
  const refused = await run("send", "noyau-agent-a1", "Report ready");
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Cannot send a message to yourself/);
  assert.deepEqual(sent, []);
});
