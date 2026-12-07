// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectClaudeCode } from "./claude-code.js";
import { detectCodex } from "./codex.js";
import { parseLenientJson } from "./files.js";
import { applyImport, buildPreview, scanTools } from "./index.js";
import { detectT3Code, t3Trigger } from "./t3code.js";
import { detectTimon, envFileNames } from "./timon.js";
import { parseToml } from "./toml.js";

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

test("lenient JSON and the TOML subset read what the tools write", () => {
  assert.deepEqual(parseLenientJson('﻿{ // c\n "a": "http://x", /* b */ "b": [1, 2,], }'), { a: "http://x", b: [1, 2] });
  const toml = parseToml('model = "gpt-5"\n[projects."/srv/a b"]\ntrust_level = "trusted"\n[mcp_servers.x]\nargs = ["-y", # note\n "pkg"]\nenv = { K = "v" }\n');
  assert.equal(toml.model, "gpt-5");
  assert.deepEqual(Object.keys(toml.projects), ["/srv/a b"]);
  assert.deepEqual(toml.mcp_servers.x, { args: ["-y", "pkg"], env: { K: "v" } });
  assert.deepEqual(envFileNames('A=1\nexport B="2"\n# C=3\n'), ["A", "B"]);
});

test("Timon: projects with logo, agents with prompt, routines, MCP and secrets by name only", async (t) => {
  const { home, env, repo } = await fixtureHome(t);
  const bundle = await detectTimon({ home, env });
  assert.deepEqual(bundle.projects.map((p) => [p.name, p.path]), [["Billing API", repo("api")]]);
  assert.equal(bundle.projects[0].logo, path.join(home, "timon", "uploads", "projects", "3f2a9c1e.png"));
  assert.equal(bundle.agents.length, 1, "ephemeral agents are left out");
  assert.deepEqual({ ...bundle.agents[0], key: undefined }, { key: undefined, name: "API coder", assistant: "claude", model: "opus", cwd: repo("api"), projectPath: repo("api"), prompt: "You maintain the API. Keep handlers small and tested.", supervised: true });
  assert.deepEqual(bundle.automations.map((a) => [a.name, a.trigger, a.destination.projectPath, a.enabled]), [
    ["Morning triage", { type: "cron", cron: "0 9 * * 1-5" }, repo("api"), true],
    ["Deploy hook", { type: "webhook" }, repo("api"), false],
  ]);
  assert.deepEqual(bundle.mcpServers.map((s) => [s.name, s.transport, s.envNames]), [["github", "stdio", ["GITHUB_TOKEN"]], ["linear", "http", []]]);
  assert.deepEqual(bundle.skills.map((s) => [s.name, s.description]), [["release-notes", "Draft release notes from merged pull requests."]]);
  const reconnect = bundle.reconnect.map((r) => r.label);
  for (const name of ["GITHUB_TOKEN", "OPENAI_API_KEY", "TELEGRAM_BOT_TOKEN", "Deploy hook", "claude · Work"]) assert.ok(reconnect.includes(name), name);
  assert.ok(!JSON.stringify(bundle).includes("sk-not-real"), "secret values never leave secrets.env");
  assert.ok(!JSON.stringify(bundle).includes("enc:1:"), "sealed values are never read");
  assert.deepEqual(bundle.notImported.map((n) => n.key).sort(), ["global-instructions", "history", "mcp:plugin-tool.json", "trigger:r3"]);
});

test("T3 Code: live projects and threads, schedules mapped to Noyau triggers, MCP from settings", async (t) => {
  const { home, env, repo } = await fixtureHome(t);
  const bundle = await detectT3Code({ home, env });
  assert.deepEqual(bundle.projects.map((p) => [p.name, p.path, Boolean(p.logo)]), [["Web app", repo("web"), true], ["api", repo("api"), false]]);
  assert.deepEqual(bundle.agents.map((a) => [a.name, a.assistant, a.model, a.cwd, a.supervised]), [
    ["Fix login flow", "claude", "claude-opus-4-6", repo("web"), true],
    ["Speed up tests", "codex", "gpt-5.5", repo("api"), false],
  ]);
  const [weekday, review] = bundle.automations;
  assert.deepEqual(weekday.trigger, { type: "cron", cron: "30 8 * * 1,2,3,4,5" });
  assert.deepEqual(weekday.destination, { projectPath: repo("web"), assistant: "codex", model: "gpt-5.5", supervised: true, worktree: true, mode: "new" });
  assert.deepEqual(review.trigger, { type: "webhook" });
  assert.deepEqual(review.webhook.filters, [{ path: "headers.x-github-event", op: "equals", value: "pull_request" }]);
  assert.equal(review.webhook.dedupKey, "{{body.pull_request.id}}");
  assert.equal(bundle.automations.length, 2, "a 1-minute interval is below Noyau's minimum");
  assert.deepEqual(bundle.mcpServers.map((s) => [s.name, s.transport, s.projectPaths, s.enabled]), [
    ["context7", "stdio", [], true], ["sentry", "http", [], false], ["playwright", "stdio", [repo("web")], true],
  ]);
  const reconnect = bundle.reconnect.map((r) => r.key);
  for (const key of ["env:Authorization", "env:PW_TOKEN", "provider:claudeAgent:ANTHROPIC_API_KEY", "secrets", "webhook:s2"]) assert.ok(reconnect.includes(key), key);
  assert.ok(!JSON.stringify(bundle).includes("not-real"), "secret files and webhook secrets are never read");
  assert.deepEqual(t3Trigger({ type: "interval", everyMs: 3_600_000 }), { type: "every", everyMinutes: 60 });
  assert.deepEqual(t3Trigger({ type: "fixed_time", timeOfDay: "7:05" }), { type: "cron", cron: "5 7 * * *" });
});

test("Claude Code and Codex: real project folders, MCP servers, skills and prompts", async (t) => {
  const { home, repo } = await fixtureHome(t);
  const claude = await detectClaudeCode({ home, env: {} });
  assert.deepEqual(claude.projects.map((p) => p.path), [repo("api"), repo("web")], "home and temporary folders are skipped");
  assert.deepEqual(claude.mcpServers.map((s) => [s.name, s.projectPaths]), [["memory", []], ["postgres", [repo("api")]]]);
  assert.deepEqual(claude.skills.map((s) => s.name), ["code-review"]);
  assert.ok(claude.reconnect.some((r) => r.key === "env:DATABASE_URL") && !JSON.stringify(claude).includes("postgres://not-real"));
  assert.ok(claude.notImported.some((n) => n.key === "CLAUDE.md" && n.reason === "native"));

  const codex = await detectCodex({ home, env: {} });
  assert.deepEqual(codex.projects.map((p) => p.path), [repo("docs"), repo("api")]);
  assert.deepEqual(codex.mcpServers.map((s) => [s.name, s.transport, s.envNames]), [["context7", "stdio", []], ["figma", "http", ["FIGMA_TOKEN"]], ["memory", "stdio", ["MEMORY_DIR"]]]);
  assert.deepEqual(codex.skills.map((s) => [s.name, Boolean(s.dir), Boolean(s.content)]), [["deploy", true, false], ["fix-test", false, true]]);
  assert.ok(codex.reconnect.some((r) => r.key === "login"));
});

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

test("MCP settings' 'import from agents' reads Codex servers with the shared TOML reader", async (t) => {
  const { home } = await fixtureHome(t);
  const { McpServersStore } = await import("../mcp-servers-store.js");
  const store = new McpServersStore(path.join(home, "noyau", "mcp-servers.json"), { homeDir: home });
  await store.load();
  await store.importFromAgents();
  const figma = store.list().find((server) => server.name === "figma");
  assert.deepEqual([figma.transport, figma.url, figma.envNames], ["http", "https://mcp.figma.com/mcp", ["FIGMA_TOKEN"]]);
  assert.ok(store.list().some((server) => server.name === "context7" && server.args.join(" ") === "-y @upstash/context7-mcp"));
});
