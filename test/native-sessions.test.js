// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NativeSessions, importLaunch, promptTitle, usedSessionKeys } from "../apps/server/native-sessions.js";

const ids = { claude: "11111111-1111-4111-8111-111111111111", sdk: "22222222-2222-4222-8222-222222222222", codex: "33333333-3333-7333-8333-333333333333", exec: "44444444-4444-7444-8444-444444444444", old: "55555555-5555-4555-8555-555555555555" };
const lines = (...items) => `${items.map((item) => JSON.stringify(item)).join("\n")}\n`;

async function fixture() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-native-"));
  const project = path.join(home, "projet");
  await fs.mkdir(project);
  const claudeDir = path.join(home, ".claude", "projects", "-projet");
  await fs.mkdir(path.join(claudeDir, ids.claude, "subagents"), { recursive: true });
  await fs.writeFile(path.join(claudeDir, `${ids.claude}.jsonl`), lines(
    { type: "user", sessionId: ids.claude, cwd: project, entrypoint: "cli", message: { role: "user", content: "<system-reminder>contexte</system-reminder>Corrige le bouton de connexion" } },
    { type: "assistant", sessionId: ids.claude, cwd: project, entrypoint: "cli", message: { role: "assistant", content: [{ type: "text", text: "Fait." }] } },
  ));
  await fs.writeFile(path.join(claudeDir, ids.claude, "subagents", "agent-1.jsonl"), lines({ type: "user", sessionId: ids.claude, cwd: project, message: { content: "sous-agent" } }));
  await fs.writeFile(path.join(claudeDir, `${ids.sdk}.jsonl`), lines({ type: "user", sessionId: ids.sdk, cwd: project, entrypoint: "sdk-cli", message: { content: "tâche headless" } }));
  const old = path.join(claudeDir, `${ids.old}.jsonl`);
  await fs.writeFile(old, lines({ type: "user", sessionId: ids.old, cwd: project, entrypoint: "cli", message: { content: "ancienne" } }));
  await fs.utimes(old, new Date("2020-01-01"), new Date("2020-01-01"));
  const codexDir = path.join(home, ".codex", "sessions", "2026", "11", "26");
  await fs.mkdir(codexDir, { recursive: true });
  await fs.writeFile(path.join(codexDir, `rollout-2026-11-26T07-00-00-${ids.codex}.jsonl`), lines(
    { type: "session_meta", payload: { id: ids.codex, cwd: project, source: "cli" } },
    { type: "response_item", payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "consignes" }] } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /projet" }] } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Ajoute un test" }] } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Ajouté." }] } },
  ));
  await fs.writeFile(path.join(codexDir, `rollout-2026-11-26T08-00-00-${ids.exec}.jsonl`), lines({ type: "session_meta", payload: { id: ids.exec, cwd: project, source: "exec" } }));
  const piDir = path.join(home, ".pi", "agent", "sessions", "--projet--");
  await fs.mkdir(piDir, { recursive: true });
  await fs.writeFile(path.join(piDir, "2026-11-26_pi.jsonl"), lines(
    { type: "session", id: "pi-session", cwd: project },
    { type: "message", message: { role: "user", content: [{ type: "text", text: "Explique ce dépôt" }] } },
  ));
  return { home, project };
}

test("prompt titles drop injected blocks", () => {
  assert.equal(promptTitle("<command-name>/clear</command-name>"), "");
  assert.equal(promptTitle("<system-reminder>x</system-reminder>  Bonjour\n le monde"), "Bonjour le monde");
  assert.equal(promptTitle("# AGENTS.md instructions"), "");
});

test("native conversations: interactive, recent, not already in Noyau", async () => {
  const { home, project } = await fixture();
  const native = new NativeSessions({ home, codexRoot: path.join(home, ".codex", "sessions") });
  const rows = await native.list();
  assert.deepEqual(rows.map((row) => [row.source, row.id]).sort(), [["claude", ids.claude], ["codex", ids.codex], ["pi", "pi-session"]]);
  const claude = rows.find((row) => row.source === "claude");
  assert.equal(claude.title, "Corrige le bouton de connexion");
  assert.equal(claude.messages, 2);
  assert.equal(claude.cwd, project);
  const codex = rows.find((row) => row.source === "codex");
  assert.equal(codex.title, "Ajoute un test");
  assert.equal(codex.messages, 2);
  const used = usedSessionKeys({ a: { threadId: ids.codex }, b: { transcriptPath: claude.file } });
  assert.deepEqual((await native.list({ used })).map((row) => row.source), ["pi"]);
});

test("import launch: Claude by session and transcript, Codex by thread, Pi by session file", async () => {
  const { home } = await fixture();
  const rows = await new NativeSessions({ home, codexRoot: path.join(home, ".codex", "sessions") }).list();
  const by = Object.fromEntries(rows.map((row) => [row.source, importLaunch(row)]));
  assert.deepEqual([by.claude.assistant, by.claude.agentSessionId, by.claude.transcriptPath.endsWith(`${ids.claude}.jsonl`)], ["claude", ids.claude, true]);
  assert.deepEqual([by.codex.assistant, by.codex.threadId, by.codex.agentSessionId], ["codex", ids.codex, undefined]);
  assert.deepEqual([by.pi.assistant, by.pi.agentSessionId.endsWith("2026-11-26_pi.jsonl")], ["pi", true]);
  assert.equal(by.claude.name, "Corrige le bouton de connexion");
  assert.throws(() => importLaunch({ source: "autre" }), /Unknown conversation source/);
});

test("import route resumes only a scanned conversation, for the primary profile", async () => {
  const { default: express } = await import("express");
  const { registerNativeSessionRoutes } = await import("../apps/server/native-session-routes.js");
  const { home, project } = await fixture();
  const created = [];
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") || "main" }; next(); });
  registerNativeSessionRoutes(app, {
    nativeSessions: new NativeSessions({ home, codexRoot: path.join(home, ".codex", "sessions") }),
    store: { all: () => ({}) },
    tmux: { create: async (entry) => { created.push(entry); return { id: "agent-1", name: entry.name }; } },
    isPrimary: (request) => request.profile.id === "main",
    engineInstalled: (assistant) => assistant !== "pi",
    projectVisible: () => false,
  });
  app.use((error, _request, response, _next) => response.status(400).json({ error: error.message }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, profile = "main") => fetch(`${base}/api/native-sessions/import`, { method: "POST", headers: { "content-type": "application/json", "x-profile": profile }, body: JSON.stringify(body) });
  try {
    const list = await (await fetch(`${base}/api/native-sessions`)).json();
    assert.equal(list.sessions.some((row) => "file" in row), false);
    assert.equal((await fetch(`${base}/api/native-sessions`, { headers: { "x-profile": "autre" } })).status, 403);
    assert.equal((await post({ source: "codex", id: "inconnu" })).status, 404);
    assert.match((await (await post({ source: "pi", id: "pi-session" })).json()).error, /is not installed/);
    assert.match((await (await post({ source: "codex", id: ids.codex, projectId: "x" })).json()).error, /Project not found/);
    const response = await post({ source: "codex", id: ids.codex });
    assert.equal(response.status, 201);
    assert.deepEqual([created[0].assistant, created[0].threadId, created[0].cwd, created[0].profileId], ["codex", ids.codex, project, "main"]);
  } finally { server.close(); }
});
