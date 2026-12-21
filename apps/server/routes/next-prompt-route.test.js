// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { sessionHistoryRoutes } from "./session-history.js";
import { closeServer, onTeardown, removeTempDir } from "../test-support/teardown.js";

const line = (role, text, second) => JSON.stringify({ type: role, timestamp: `2026-12-01T00:00:0${second}Z`, message: { role, content: role === "user" ? text : [{ type: "text", text }], stop_reason: "end_turn" } });

async function suggestionFor(t, answer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-next-prompt-"));
  onTeardown(t, () => removeTempDir(dir));
  const transcriptPath = path.join(dir, "transcript.jsonl");
  await fs.writeFile(transcriptPath, `${line("user", "Fix the menu", 1)}\n${line("assistant", answer, 2)}\n`);
  let modelCalls = 0;
  const suggestions = async () => {
    modelCalls += 1;
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"suggestion":"Push the branch."}' } }] }) };
  };
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: "alex" }; next(); });
  app.use(sessionHistoryRoutes({
    LLM_PROXY_URL: "http://proxy",
    aiFetch: { suggestions },
    aiJobs: { run: (_key, job) => job() },
    agentArchiveService: {},
    agentMap: { transcriptEntries: async () => [] },
    assertSessionWritable: () => {},
    handover: { claudeFile: async () => transcriptPath },
    store: { get: () => ({ name: "Atlas", assistant: "claude" }) },
  }));
  const server = await new Promise((resolve) => { const started = app.listen(0, "127.0.0.1", () => resolve(started)); });
  onTeardown(t, () => closeServer(server));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/sessions/a/next-prompt`);
  const { suggestion, source } = await response.json();
  return { suggestion, source, modelCalls };
}

test("a reply that already offers its next step is not sent to the model", async (t) => {
  assert.deepEqual(await suggestionFor(t, "Done.\n\nWant me to open the PR?"), { suggestion: "Yes, go ahead.", source: "heuristic", modelCalls: 0 });
});

test("the model still suggests a message when the reply offers nothing", async (t) => {
  assert.deepEqual(await suggestionFor(t, "The menu is aligned."), { suggestion: "Push the branch.", source: "ai", modelCalls: 1 });
});
