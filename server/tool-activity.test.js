// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ToolLog, parseToolLine, codexExecTools, patchDiffs, lineDiff, redactSecrets, readToolLog, toolsForWindow, callDetail, describeTool } from "./tool-activity.js";

const feed = (lines, assistant) => { const log = new ToolLog(); for (const line of lines) for (const event of parseToolLine(JSON.stringify(line), assistant)) log.add(event); return log.list(); };

test("Claude : appel Bash apparié à son résultat avec code de sortie", () => {
  const calls = feed([
    { type: "assistant", timestamp: "2026-11-26T10:00:00Z", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "npm test", description: "Run tests" } }] } },
    { type: "user", timestamp: "2026-11-26T10:00:05Z", message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "Exit code 1\nboom" }] } },
    { type: "assistant", timestamp: "2026-11-26T10:00:06Z", message: { content: [{ type: "tool_use", id: "t2", name: "Edit", input: { file_path: "/a/b.js", old_string: "x\ny", new_string: "x\nz" } }] } },
  ], "claude");
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0].kind, calls[0].status, calls[0].exitCode, calls[0].output], ["command", "error", 1, "boom"]);
  assert.equal(calls[1].status, "running");
  assert.deepEqual(calls[1].diffs[0].lines, [" x", "-y", "+z"]);
});

test("Claude : les copies api-request-blob sont ignorées", () => {
  const calls = feed([{ type: "api-request-blob", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } }], "claude");
  assert.equal(calls.length, 0);
});

test("Codex : script exec lu sans exécution, sortie et attente", () => {
  const source = 'const r = await tools.exec_command({cmd:"rg -n \\"foo\\" src",workdir:"/w"});text(r.output)';
  assert.deepEqual(codexExecTools(source)[0], { name: "exec_command", input: { cmd: 'rg -n "foo" src', workdir: "/w" } });
  const calls = feed([
    { timestamp: "2026-11-26T10:00:00Z", type: "response_item", payload: { type: "custom_tool_call", call_id: "c1", name: "exec", input: source } },
    { timestamp: "2026-11-26T10:00:01Z", type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: [{ type: "input_text", text: "Script running with cell ID 7\nWall time 1s\n" }] } },
    { timestamp: "2026-11-26T10:00:02Z", type: "response_item", payload: { type: "function_call", call_id: "w1", name: "wait", arguments: '{"cell_id":"7"}' } },
    { timestamp: "2026-11-26T10:00:09Z", type: "response_item", payload: { type: "function_call_output", call_id: "w1", output: "Script failed\nWall time 8s\nOutput:\nProcess exited with code 2" } },
  ], "codex");
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].title, calls[0].status, calls[0].exitCode], ['rg -n "foo" src', "error", 2]);
});

test("Codex : apply_patch donne un diff par fichier", () => {
  const diffs = patchDiffs("*** Begin Patch\n*** Update File: src/a.js\n@@\n-old\n+new\n*** Add File: b.md\n+hi\n*** End Patch");
  assert.deepEqual(diffs.map((diff) => [diff.path, diff.action, diff.lines.length]), [["src/a.js", "update", 3], ["b.md", "add", 1]]);
});

test("Antigravity : appels sans identifiant appariés dans l'ordre", () => {
  const calls = feed([
    { step_index: 3, type: "PLANNER_RESPONSE", source: "MODEL", created_at: "2026-11-26T10:00:00Z", tool_calls: [{ name: "run_command", args: { CommandLine: "make" } }, { name: "read_file", args: { Path: "/x/y.py" } }] },
    { step_index: 4, type: "GENERIC", source: "MODEL", status: "DONE", created_at: "2026-11-26T10:00:02Z", content: "Command exited with code 0.\n\nCommand output:\nok" },
    { step_index: 5, type: "GENERIC", source: "MODEL", status: "DONE", created_at: "2026-11-26T10:00:03Z", content: "contenu" },
  ], "antigravity");
  assert.deepEqual(calls.map((call) => [call.kind, call.status, call.exitCode]), [["command", "ok", 0], ["read", "ok", null]]);
  assert.equal(calls[0].output, "ok");
});

test("secrets masqués et diff borné", () => {
  assert.equal(redactSecrets("API_KEY=abcdef123456 ok"), "API_KEY=[secret masqué] ok"); // gitleaks:allow
  assert.match(redactSecrets("token " + "ghp_" + "abcdefghijklmnopqrstuvwxyz0123"), /\[secret masqué\]/);
  assert.deepEqual(lineDiff("", "a\nb").lines, ["+a", "+b"]);
  assert.equal(describeTool("mcp__notion__search", {}).kind, "mcp");
});

test("lecture incrémentale et fenêtre de messages", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tool-activity-"));
  const file = path.join(dir, "t.jsonl");
  const line = (id, at) => `${JSON.stringify({ type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id, name: "Read", input: { file_path: `/p/${id}.js` } }] } })}\n`;
  await fs.writeFile(file, line("a", "2026-11-26T09:00:00Z"));
  assert.equal((await readToolLog(file, "claude")).list().length, 1);
  await fs.appendFile(file, line("b", "2026-11-26T10:00:00Z"));
  const calls = (await readToolLog(file, "claude")).list();
  assert.deepEqual(calls.map((call) => call.id), ["a", "b"]);
  const shown = toolsForWindow(calls, [{ at: Date.parse("2026-11-26T09:30:00Z") }]);
  assert.deepEqual(shown.map((call) => call.id), ["b"]);
  assert.equal(callDetail(calls[1]).detail, "/p/b.js");
  await fs.rm(dir, { recursive: true, force: true });
});

test("route de détail : refus hors périmètre puis détail", async () => {
  const { toolActivityRoutes } = await import("./tool-activity-routes.js");
  const express = (await import("express")).default;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tool-route-"));
  const file = path.join(dir, "t.jsonl");
  await fs.writeFile(file, `${JSON.stringify({ type: "assistant", timestamp: "2026-11-26T09:00:00Z", message: { content: [{ type: "tool_use", id: "x1", name: "Bash", input: { command: "echo TOKEN=supersecret1" } }] } })}\n`);
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: "p" }; next(); });
  app.use("/api/sessions", toolActivityRoutes({ visible: (_request, id) => id === "ok", metadata: () => ({ assistant: "claude" }), transcriptFile: async () => file }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/sessions`;
  assert.equal((await fetch(`${base}/autre/tool-call/x1`)).status, 404);
  const detail = await (await fetch(`${base}/ok/tool-call/x1`)).json();
  assert.equal(detail.command, "echo TOKEN=[secret masqué]");
  server.close();
  await fs.rm(dir, { recursive: true, force: true });
});
