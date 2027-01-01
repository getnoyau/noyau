// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyImport, buildPreview, scanTools } from "./index.js";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const TEXT = /\.(json|md|toml|env|sql)$/;

// Copies the fixtures into a fresh home, with __HOME__ pointing at it, and builds the SQLite files from their .sql dumps.
async function fixtureHome(t) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tool-import-")));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const copy = async (from, to) => {
    for (const entry of await fs.readdir(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dst = path.join(to, entry.name);
      if (entry.isDirectory()) { await fs.mkdir(dst, { recursive: true }); await copy(src, dst); }
      else if (TEXT.test(entry.name)) await fs.writeFile(dst, (await fs.readFile(src, "utf8")).replaceAll("__HOME__", home));
      else await fs.copyFile(src, dst);
    }
  };
  await copy(FIXTURES, home);
  const { DatabaseSync } = await import("node:sqlite");
  for (const [sql, db] of [["timon/timon.sql", "timon/timon.db"], ["t3/state.sql", "t3/userdata/statev2.sqlite"]]) {
    const database = new DatabaseSync(path.join(home, db));
    database.exec(await fs.readFile(path.join(home, sql), "utf8"));
    database.close();
  }
  await fs.rename(path.join(home, "claude", ".claude.json"), path.join(home, ".claude.json"));
  await fs.rename(path.join(home, "claude", ".claude"), path.join(home, ".claude"));
  await fs.rename(path.join(home, "codex", ".codex"), path.join(home, ".codex"));
  const env = { TIMON_HOME: path.join(home, "timon"), T3CODE_HOME: path.join(home, "t3") };
  return { home, env, repo: (name) => path.join(home, "repos", name) };
}

function fakeServices(state) {
  let n = 0;
  return {
    existing: async () => structuredClone(state),
    createProject: async (input) => { const id = `p${++n}`; state.projects.push({ id, name: input.name, rootPath: input.rootPath, logoPath: input.logoPath }); return { id }; },
    addMcpServer: async (input) => { state.mcpServers.push(input); return { id: `m${++n}` }; },
    createSkill: async (input) => { state.skills.push(input); },
    createAutomation: async (input) => { state.automations.push(input); return { id: `a${++n}` }; },
    createAgent: async (input) => { state.agents.push(input); return { id: `g${++n}` }; },
  };
}

test("preview merges tools, flags conflicts, and import is idempotent", async (t) => {
  const { home, env, repo } = await fixtureHome(t);
  const bundles = await scanTools({ home, env });
  assert.deepEqual(bundles.map((b) => b.tool), ["timon", "t3code", "claude-code", "codex"]);
  const state = { projects: [{ id: "existing", name: "Docs", rootPath: repo("docs") }], mcpServers: [{ name: "context7", transport: "stdio", command: "npx", args: ["-y", "@upstash/context7-mcp"] }], skills: [], automations: [], agents: [] };
  const preview = buildPreview(bundles, state);
  const item = (id) => preview.items.find((entry) => entry.id === id);
  assert.deepEqual(item(`projects:${repo("api")}`).sources, ["Timon", "T3 Code", "Claude Code", "Codex"]);
  assert.equal(item(`projects:${repo("docs")}`).status, "exists");
  assert.equal(preview.items.filter((entry) => entry.kind === "mcpServers" && entry.name === "context7")[0].status, "exists");
  const memory = preview.items.filter((entry) => entry.kind === "mcpServers" && entry.name === "memory");
  assert.deepEqual(memory.map((entry) => entry.status), ["new", "conflict"]);
  assert.ok(preview.items.filter((entry) => entry.kind === "agents").every((entry) => !entry.selected), "agents are never preselected");

  const selected = preview.items.filter((entry) => entry.selected || entry.kind === "agents" || entry.status === "conflict").map((entry) => entry.id);
  const services = fakeServices(state);
  const first = await applyImport(preview, selected, services);
  assert.deepEqual(first.failed, []);
  const api = state.projects.find((p) => p.rootPath === repo("api"));
  assert.equal(api.name, "Billing API");
  assert.ok(api.logoPath.endsWith("3f2a9c1e.png"));
  assert.equal(state.mcpServers.find((s) => s.name === "postgres").scope, "projects");
  assert.deepEqual(state.mcpServers.find((s) => s.name === "postgres").projectIds, [api.id]);
  assert.ok(state.mcpServers.some((s) => s.name === "memory-codex"), "a second server with the same name is renamed");
  assert.ok(state.automations.every((a) => a.enabled === false), "imported automations start paused");
  assert.equal(state.automations.find((a) => a.name === "Morning triage").destination.project, api.id);
  assert.deepEqual(state.automations.find((a) => a.name === "PR review").webhook.signature, { header: "x-hub-signature-256", prefix: "sha256=", encoding: "hex", required: true });
  assert.equal(state.agents.find((a) => a.name === "API coder").projectId, api.id);
  assert.equal(state.skills.length, 4);
  const counts = { projects: state.projects.length, mcpServers: state.mcpServers.length, skills: state.skills.length, automations: state.automations.length, agents: state.agents.length };

  // Second run: the fresh preview marks everything as existing and nothing new is created.
  const again = buildPreview(await scanTools({ home, env }), state);
  assert.deepEqual(again.items.filter((entry) => entry.status !== "exists").map((entry) => entry.id), []);
  const second = await applyImport(again, again.items.map((entry) => entry.id), services);
  assert.deepEqual(second.created, []);
  assert.equal(state.projects.length, counts.projects);
  assert.equal(state.automations.length, counts.automations);
  assert.equal(state.agents.length, counts.agents);
});
