// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ToolLog, parseToolLine, codexExecTools, patchDiffs, lineDiff, redactSecrets, readToolLog, toolsForWindow, callDetail, describeTool, latestPlanSteps, parsePanePlanSteps } from "./tool-activity.js";

const feed = (lines, assistant) => { const log = new ToolLog(); for (const line of lines) for (const event of parseToolLine(JSON.stringify(line), assistant)) log.add(event); return log.list(); };

test("Claude: Bash call paired with its result and exit code", () => {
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

test("Claude: api-request-blob copies are ignored", () => {
  const calls = feed([{ type: "api-request-blob", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } }], "claude");
  assert.equal(calls.length, 0);
});

test("Codex: exec script read without execution, output and wait", () => {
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

test("Codex: apply_patch yields one diff per file", () => {
  const diffs = patchDiffs("*** Begin Patch\n*** Update File: src/a.js\n@@\n-old\n+new\n*** Add File: b.md\n+hi\n*** End Patch");
  assert.deepEqual(diffs.map((diff) => [diff.path, diff.action, diff.lines.length]), [["src/a.js", "update", 3], ["b.md", "add", 1]]);
});

test("Antigravity: calls without id paired in order", () => {
  const calls = feed([
    { step_index: 3, type: "PLANNER_RESPONSE", source: "MODEL", created_at: "2026-11-26T10:00:00Z", tool_calls: [{ name: "run_command", args: { CommandLine: "make" } }, { name: "read_file", args: { Path: "/x/y.py" } }] },
    { step_index: 4, type: "GENERIC", source: "MODEL", status: "DONE", created_at: "2026-11-26T10:00:02Z", content: "Command exited with code 0.\n\nCommand output:\nok" },
    { step_index: 5, type: "GENERIC", source: "MODEL", status: "DONE", created_at: "2026-11-26T10:00:03Z", content: "contenu" },
  ], "antigravity");
  assert.deepEqual(calls.map((call) => [call.kind, call.status, call.exitCode]), [["command", "ok", 0], ["read", "ok", null]]);
  assert.equal(calls[0].output, "ok");
});

test("secrets masked and diff bounded", () => {
  assert.equal(redactSecrets("API_KEY=abcdef123456 ok"), "API_KEY=[secret redacted] ok"); // gitleaks:allow
  assert.match(redactSecrets("token " + "ghp_" + "abcdefghijklmnopqrstuvwxyz0123"), /\[secret redacted\]/);
  assert.deepEqual(lineDiff("", "a\nb").lines, ["+a", "+b"]);
  assert.equal(describeTool("mcp__notion__search", {}).kind, "mcp");
});

test("incremental read and message window", async () => {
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

test("detail route: refuses out of scope, then returns detail", async (t) => {
  const { toolActivityRoutes } = await import("./tool-activity-routes.js");
  const express = (await import("express")).default;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tool-route-"));
  const file = path.join(dir, "t.jsonl");
  await fs.writeFile(file, `${JSON.stringify({ type: "assistant", timestamp: "2026-11-26T09:00:00Z", message: { content: [{ type: "tool_use", id: "x1", name: "Bash", input: { command: "echo TOKEN=supersecret1" } }] } })}\n`);
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: "p" }; next(); });
  app.use("/api/sessions", toolActivityRoutes({ visible: (_request, id) => id === "ok", metadata: () => ({ assistant: "claude" }), transcriptFile: async () => file }));
  const server = app.listen(0);
  t.after(() => server.close());
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const base = `http://127.0.0.1:${server.address().port}/api/sessions`;
  assert.equal((await fetch(`${base}/autre/tool-call/x1`)).status, 404);
  const detail = await (await fetch(`${base}/ok/tool-call/x1`)).json();
  assert.equal(detail.command, "echo TOKEN=[secret redacted]");
});

test("tool log bounds oversized inputs and streams incremental reads across oversized lines", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tool-bounded-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "t.jsonl");
  const huge = "x".repeat(50_000);
  const giantLine = `${JSON.stringify({ type: "assistant", timestamp: "2026-11-26T08:00:00Z", message: { content: [{ type: "tool_use", id: "big", name: "Bash", input: { command: "a".repeat(5 * 1024 * 1024) } }] } })}\n`;
  const normalLine = `${JSON.stringify({ type: "assistant", timestamp: "2026-11-26T09:00:00Z", message: { content: [{ type: "tool_use", id: "k1", name: "Bash", input: { command: huge } }] } })}\n`;
  await fs.writeFile(file, giantLine + normalLine);
  const calls = (await readToolLog(file, "claude")).list();
  assert.deepEqual(calls.map((call) => call.id), ["k1"]);
  assert.ok(calls[0].input.length <= 6_001);
  assert.ok(calls[0].command.length <= 6_001);
});

test("latestPlanSteps replays Claude Code TaskCreate and TaskUpdate into one checklist", () => {
  const at = "2026-12-07T03:00:00Z";
  const use = (id, name, input) => ({ type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id, name, input }] } });
  const result = (id, text) => ({ type: "user", timestamp: at, message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
  const calls = feed([
    use("a", "TaskCreate", { subject: "Upgrade mermaid", description: "…" }), result("a", "Task #4 created successfully: Upgrade mermaid"),
    use("b", "TaskCreate", { subject: "Run the e2e" }), result("b", "Task #5 created successfully: Run the e2e"),
    use("c", "TaskCreate", { subject: "Throwaway" }), result("c", "Task #6 created successfully: Throwaway"),
    use("d", "TaskUpdate", { taskId: "4", status: "completed" }),
    use("e", "TaskUpdate", { taskId: "5", status: "in_progress", subject: "Run the Mermaid e2e" }),
    use("f", "TaskUpdate", { taskId: "6", status: "deleted" }),
    use("g", "TaskUpdate", { taskId: "99", status: "completed" }),
  ], "claude");
  const plan = latestPlanSteps(calls, [], { working: true });
  assert.deepEqual(plan?.steps, [{ title: "Upgrade mermaid", status: "done" }, { title: "Run the Mermaid e2e", status: "in_progress" }]);
  assert.equal(plan?.done, 1);
  assert.equal(plan?.total, 2);
  // Without a numbered result (output not read yet), tasks are numbered in creation order like Claude Code does.
  const unnumbered = feed([use("x", "TaskCreate", { subject: "First" }), use("y", "TaskUpdate", { taskId: "1", status: "in_progress" })], "claude");
  assert.deepEqual(latestPlanSteps(unnumbered)?.steps, [{ title: "First", status: "in_progress" }]);
  assert.equal(latestPlanSteps(feed([use("z", "TaskList", {})], "claude")), null);
});

test("parsePanePlanSteps extracts live terminal step checklists and latestPlanSteps preserves active incomplete plans", () => {
  const pane = [
    "• Ran command",
    "  1/4 steps · Running command... 5s",
    "  └ ✓ Inspect branches, CI, and Dependabot PRs",
    "    ● Fix dependencies, clean Dependabot, create beta",
    "    ○ Redesign OG images for getnoyau.com",
    "    ○ Deploy getnoyau.com and verify",
    "",
    "> ",
  ].join("\n");
  const parsed = parsePanePlanSteps(pane);
  assert.equal(parsed?.done, 1);
  assert.equal(parsed?.total, 4);
  assert.deepEqual(parsed?.steps.map((s) => s.status), ["done", "in_progress", "pending", "pending"]);

  const calls = feed([
    {
      type: "PLANNER_RESPONSE",
      step_index: 10,
      created_at: "2026-12-06T16:00:00Z",
      tool_calls: [{ name: "update_steps", args: { steps: JSON.stringify([{ title: "Step 1", status: "done" }, { title: "Step 2", status: "in_progress" }]) } }],
    },
  ], "antigravity");
  const laterUser = [{ direction: "in", at: Date.parse("2026-12-06T16:02:00Z") }];
  assert.equal(latestPlanSteps(calls, laterUser, { working: false }), null);
  const active = latestPlanSteps(calls, laterUser, { working: true });
  assert.equal(active?.done, 1);
  assert.equal(active?.total, 2);
});

test("Google tool calls show the service and the action, not the raw command", () => {
  assert.deepEqual(describeTool("Bash", { command: "node /srv/noyau/scripts/noyau-google.mjs calendar_list --from 2026-12-08" }), { kind: "google", title: "Google Calendar · events", detail: "", command: "node /srv/noyau/scripts/noyau-google.mjs calendar_list --from 2026-12-08" });
  assert.deepEqual(describeTool("mcp__noyau__google_gmail_send", { to: "bob@example.com" }), { kind: "google", title: "Gmail · send", detail: "bob@example.com" });
});
