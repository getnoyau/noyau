// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { extractClaudeMessages, extractCodexMessages, HandoverService } from "../apps/server/handover.js";

const antigravityConversationId = "6f9dcc27-364b-4ee4-8d8a-9e3cc4cb1c47";

const codexLines = [
  { payload: { type: "message", role: "user", content: [{ type: "input_text", text: "corrige le bouton Esc" }] } },
  { payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "<turn_aborted>\nignored\n</turn_aborted>" }] } },
  { payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Correctif   appliqué\nsur iOS" }] } },
].map((item) => JSON.stringify(item)).join("\n");

const claudeLines = [
  { type: "user", message: { role: "user", content: "relance le déploiement" } },
  { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Service redémarré." }, { type: "tool_use", name: "Bash" }] } },
  { type: "summary", summary: "ignored" },
].map((item) => JSON.stringify(item)).join("\n");

test("Codex transcript keeps user and assistant turns only", () => {
  assert.deepEqual(extractCodexMessages(codexLines), [
    { role: "user", text: "corrige le bouton Esc" },
    { role: "assistant", text: "Correctif appliqué sur iOS" },
  ]);
});

test("Claude transcript keeps text blocks only", () => {
  assert.deepEqual(extractClaudeMessages(claudeLines), [
    { role: "user", text: "relance le déploiement" },
    { role: "assistant", text: "Service redémarré." },
  ]);
});

test("strict handover never reads a different agent's latest conversation in the same workspace", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-handover-strict-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cwd = "/workspace/shared";
  const codexRoot = path.join(root, "codex");
  const claudeRoot = path.join(root, "claude");
  const antigravityRoot = path.join(root, "agy");
  await fs.mkdir(codexRoot, { recursive: true });
  await fs.mkdir(path.join(claudeRoot, "-workspace-shared"), { recursive: true });
  await fs.writeFile(path.join(codexRoot, "rollout-other.jsonl"), `{"payload":{"cwd":"${cwd}"}}\n${codexLines}`);
  await fs.writeFile(path.join(claudeRoot, "-workspace-shared", "other.jsonl"), claudeLines);
  const logs = path.join(antigravityRoot, "brain", antigravityConversationId, ".system_generated", "logs");
  await fs.mkdir(logs, { recursive: true });
  await fs.writeFile(path.join(antigravityRoot, "history.jsonl"), JSON.stringify({ workspace: cwd, conversationId: antigravityConversationId, timestamp: 42 }));
  await fs.writeFile(path.join(logs, "transcript_full.jsonl"), JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "Exact conversation selected." }));
  const service = new HandoverService({ codexRoot, claudeRoot, antigravityRoot });
  for (const assistant of ["codex", "claude", "antigravity"]) {
    assert.deepEqual(await service.messages({ assistant, cwd, strict: true }), []);
    assert.deepEqual(await service.messages({ assistant, cwd, strict: true, threadId: "missing", agentSessionId: "missing", conversationId: "00000000-0000-0000-0000-000000000000" }), []);
  }
  assert.deepEqual(await service.messages({ assistant: "antigravity", cwd, strict: true, conversationId: antigravityConversationId }), [{ role: "assistant", text: "Exact conversation selected." }]);
  assert.ok((await service.messages({ assistant: "codex", cwd, strict: true, threadId: "other" })).length > 0);
  assert.ok((await service.messages({ assistant: "claude", cwd, strict: true, agentSessionId: "other" })).length > 0);
});
