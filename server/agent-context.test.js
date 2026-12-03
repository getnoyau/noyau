// SPDX-License-Identifier: AGPL-3.0-only
// Sandboxed agents (.data hidden) get their context from the API with their own token, never another account's.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { agentToken } from "./agent-tokens.js";
import { agentContext, inSandbox } from "./agent-context.js";
import { ATLAS, ORBIT, hasTmux, root, startServer } from "./test-support/real-server.js";

const run = promisify(execFile);

test("inSandbox: the sandbox flag, or an agent token with no readable sessions file", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-agent-context-"));
  try {
    assert.equal(inSandbox(dir, {}), false);
    assert.equal(inSandbox(dir, { NOYAU_SANDBOX: "1" }), true);
    assert.equal(inSandbox(dir, { NOYAU_AGENT_TOKEN: "nya_x" }), true);
    await fs.writeFile(path.join(dir, "sessions.json"), "{}");
    assert.equal(inSandbox(dir, { NOYAU_AGENT_TOKEN: "nya_x" }), false);
    const local = await agentContext({ dataDir: dir, env: { NOYAU_AGENT_TOKEN: "nya_x" }, fetchImpl: () => assert.fail("no API call outside the sandbox") });
    assert.equal(local.token, "nya_x");
    // Isolated agent user: the file exists (stat works through the ACL) but cannot be read.
    assert.equal(inSandbox(dir, { NOYAU_AGENT_TOKEN: "nya_x", NOYAU_AGENT_ISOLATED: "1" }), true);
    if (process.getuid?.() !== 0) {
      await fs.chmod(path.join(dir, "sessions.json"), 0o000);
      assert.equal(inSandbox(dir, { NOYAU_AGENT_TOKEN: "nya_x" }), true);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a sandboxed agent reads its own context and drives its scripts through the API", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { port, master, sam, alex, anyone } = await startServer(t, {
    prepare: async ({ data: dir, dir: home }) => {
      for (const [folder, project] of [["atlas", "Atlas"], ["orbit", "Orbit"]]) {
        const modules = path.join(home, "home", "projects", folder, ".noyau", "modules");
        await fs.mkdir(modules, { recursive: true });
        await fs.writeFile(path.join(modules, "notes.json"), JSON.stringify({ id: "notes", project, name: `Notes ${project}`, knowledge: { provider: "notion" } }));
      }
      const file = path.join(dir, "sessions.json");
      const sessions = JSON.parse(await fs.readFile(file, "utf8"));
      sessions["sam-agent"] = { profileId: "sam", projectId: ATLAS, name: "Sam agent", assistant: "claude", cwd: dir, agentSessionId: "claude-sam" };
      await fs.writeFile(file, JSON.stringify(sessions));
    },
  });
  const samAgent = agentToken(master, "sam-agent");
  const asAgent = anyone(samAgent);

  await t.test("GET /api/agent/self answers an agent token only, with its own account and project", async () => {
    const self = await asAgent("GET", "/api/agent/self");
    assert.equal(self.status, 200);
    assert.equal(self.data.sessionId, "sam-agent");
    assert.deepEqual(self.data.profile, { id: "sam", name: "Sam" });
    assert.equal(self.data.project.id, ATLAS);
    assert.equal(self.data.project.access, "write");
    assert.equal((await sam("GET", "/api/agent/self")).status, 404, "a person's login is not an agent");
    assert.equal((await alex("GET", "/api/agent/self")).status, 404, "nor is the machine key");
    assert.equal((await anyone(agentToken("wrong-secret", "sam-agent"))("GET", "/api/agent/self")).status, 401);
  });

  await t.test("statusline: an agent token reports its own session only", async () => {
    const own = await asAgent("POST", "/api/hooks/claude-statusline", { json: { session_id: "claude-sam", context_window: { context_window_size: 400000 } }, headers: { "x-noyau-session-id": "sam-agent" } });
    assert.equal(own.status, 204);
    assert.equal((await asAgent("POST", "/api/hooks/claude-statusline", { json: {}, headers: { "x-noyau-session-id": "atlas-agent" } })).status, 403);
    assert.equal((await asAgent("POST", "/api/hooks/claude-statusline", { json: {} })).status, 403);
  });

  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-agent-sandbox-"));
  t.after(() => fs.rm(sandbox, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: sandbox, NOYAU_SANDBOX: "1", NOYAU_DATA_DIR: sandbox, NOYAU_AGENT_TOKEN: samAgent, NOYAU_SESSION_ID: "sam-agent", NOYAU_API_URL: `https://127.0.0.1:${port}` };

  await t.test("agentContext in the sandbox lists only what the agent's account can see", async () => {
    const tls = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    t.after(() => { if (tls === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = tls; });
    const context = await agentContext({ dataDir: sandbox, apiUrl: env.NOYAU_API_URL, projects: true, profiles: true, env });
    assert.equal(context.sandboxed, true);
    assert.equal(context.token, samAgent);
    assert.equal(context.sessions["sam-agent"].projectId, ATLAS);
    assert.ok(context.projects[ATLAS] && !context.projects[ORBIT], "Orbit stays private to Alex");
    assert.equal(context.profiles.sam.name, "Sam");
    assert.equal(context.projects[ATLAS].profileId, "alex", "the project keeps its real owner");
  });

  await t.test("noyau-todo and noyau-board work without .data", async () => {
    const added = await run(process.execPath, [path.join(root, "scripts/noyau-todo.mjs"), "add", "Tâche du bac à sable"], { cwd: sandbox, env });
    assert.match(added.stdout, /"created"/);
    const view = (await alex("GET", "/api/todos")).data;
    const todo = view.todos.find((item) => item.text === "Tâche du bac à sable");
    assert.ok(todo, "the owner sees the task in the shared project");
    assert.equal(todo.projectId || view.folders.find((folder) => folder.id === todo.folderId)?.projectId, ATLAS);
    const board = await run(process.execPath, [path.join(root, "scripts/noyau-board.mjs"), "list"], { cwd: sandbox, env }).catch((error) => error);
    assert.doesNotMatch(`${board.stderr || ""}`, /Projet inconnu/, "the board finds the agent's project");
    const hidden = await run(process.execPath, [path.join(root, "scripts/noyau-board.mjs"), "list", "--project", "Orbit"], { cwd: sandbox, env }).catch((error) => error);
    assert.match(`${hidden.stderr || ""}`, /introuvable/, "a private project of another account stays unknown");
  });

  await t.test("noyau-knowledge reads only the knowledge modules the agent's account reaches", async () => {
    for (const project of [ATLAS, ORBIT]) assert.equal((await alex("POST", `/api/modules/${project}--notes/install`)).status, 201);
    const status = JSON.parse((await run(process.execPath, [path.join(root, "scripts/noyau-knowledge.mjs"), "status"], { cwd: sandbox, env })).stdout);
    assert.deepEqual(status.map((item) => item.module), [`${ATLAS}--notes`], "Orbit's module stays private to Alex");
    assert.equal(status[0].configured, false);
    const search = JSON.parse((await run(process.execPath, [path.join(root, "scripts/noyau-knowledge.mjs"), "search", "plan"], { cwd: sandbox, env })).stdout);
    assert.match(search[0].error, /Connexion Notion requise/, "the search reaches the module through the API");
    assert.equal((await asAgent("GET", `/api/modules/${ORBIT}--notes/knowledge/search?q=plan`)).status, 404);
  });

});
