// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConversationService } from "./conversation-service.js";

test("the conversation view adds relayed files from the projects its viewer sees", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "conversation-service-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const depositedAt = new Date("2026-12-16T16:48:58.832Z");
  for (const [projectId, name] of [["shared", "voty.mp4"], ["hidden", "secret.pdf"]]) {
    const file = path.join(dataDir, "project-files", projectId, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "x");
    await fs.utimes(file, depositedAt, depositedAt);
  }
  const transcript = path.join(dataDir, "transcript.jsonl");
  await fs.writeFile(transcript, [
    { type: "user", timestamp: "2026-12-16T16:47:53.431Z", message: { role: "user", content: "Make the video" } },
    { type: "assistant", timestamp: "2026-12-16T16:49:19.539Z", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Ready: voty.mp4 and secret.pdf" }] } },
  ].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  const metadata = { assistant: "claude", agentId: "agent-1", projectId: "shared" };
  const service = new ConversationService({
    CONTEXT_TRANSITION_MAX_MS: 0,
    agentMap: {},
    autonomousAgents: { view: () => null },
    dataDir,
    handover: { claudeFile: async () => transcript },
    mcpSignInPending: () => false,
    projectVisible: (_profileId, projectId) => projectId !== "hidden",
    projects: { all: () => ({ hidden: {}, shared: {} }) },
    promptWatcher: { isWaiting: () => false },
    providerState: new Map(),
    store: { get: () => metadata },
    subagentReader: { list: async () => [], known: () => [] },
    tmux: { list: async () => [{ id: "session-1", assistant: "claude", projectId: "shared" }], capture: async () => "", captureVisible: async () => "" },
    usage: {},
  });
  const view = await service.build({ profileId: "alex", sessionId: "session-1", limit: 20 });
  assert.deepEqual(view.fileDeliveries.map((file) => [file.projectId, file.name]), [["shared", "voty.mp4"]]);
  assert.equal(view.fileDeliveries[0].replyAt, view.messages.at(-1).at);
});

test("an Antigravity conversation is judged on the pool of its own model", () => {
  const families = [{ family: "Gemini Models", windowMinutes: 300, remainingPercent: 0 }, { family: "Claude and GPT models", windowMinutes: 300, remainingPercent: 100 }];
  const service = new ConversationService({ providerState: new Map([["antigravity", { families, defaultModel: "Claude Opus 5.5 (Medium)" }]]) });
  const left = (model) => service.quotaFor({ assistant: "antigravity" }, { model }).windows[0].remainingPercent;
  assert.equal(left("gemini-4-neon-high"), 0);
  assert.equal(left("claude-opus-5-5-medium"), 100);
  assert.equal(left(undefined), 100);
});
