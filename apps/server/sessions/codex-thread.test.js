// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UsageService } from "../usage.js";
import { followCodexThread } from "./codex-thread.js";

const FIRST = "01a2acd9-6590-7e72-9aaa-bfa64ec70f39";
const SECOND = "01a2acd9-872b-7e52-935c-946a354306ef";
const SUBAGENT = "01a2acd9-d788-7110-9b9f-2d85c6f79232";
const EXEC = "01a2acd9-e788-7110-9b9f-2d85c6f79233";

const user = (at, text) => ({ timestamp: at, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
const rollout = (meta, ...entries) => `${[{ type: "session_meta", payload: { base_instructions: "x".repeat(30_000), ...meta } }, ...entries].map((entry) => JSON.stringify(entry)).join("\n")}\n`;

// A process holding the files open stands for the pane's Codex, which keeps every thread of its session open.
async function openIn(t, files) {
  const child = spawn(process.execPath, ["-e", 'for (const file of process.argv.slice(1)) require("fs").openSync(file, "a"); console.log("ready"); setInterval(() => {}, 1000)', ...files], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => child.kill());
  await once(child.stdout, "data");
  return child.pid;
}

async function setup(t, threads) {
  const codexRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-codex-thread-"));
  t.after(() => fs.rm(codexRoot, { recursive: true, force: true }));
  const files = [];
  for (const [id, text] of threads) {
    const file = path.join(codexRoot, `rollout-2026-12-25T11-57-38-${id}.jsonl`);
    await fs.writeFile(file, text);
    files.push(file);
  }
  const entries = { agent: { assistant: "codex", threadId: FIRST, name: "Icons" } };
  const store = { get: (id) => entries[id], set: async (id, value) => { entries[id] = value; } };
  const session = { id: "agent", assistant: "codex", panePid: await openIn(t, files) };
  return { store, session, usage: new UsageService({ codexRoot }) };
}

test("the agent follows the thread typed into after /new, not a subagent or codex exec", async (t) => {
  const { store, session, usage } = await setup(t, [
    [FIRST, rollout({ source: "vscode", thread_source: "user" }, user("2026-12-25T10:57:42.041Z", "hello one"))],
    [SECOND, rollout({ source: "vscode", thread_source: "user" }, user("2026-12-25T10:57:50.564Z", "hello two"))],
    [SUBAGENT, rollout({ source: { subagent: {} }, thread_source: "subagent" }, user("2026-12-25T10:59:00.000Z", "check the icons"))],
    [EXEC, rollout({ source: "exec", thread_source: "user" }, user("2026-12-25T10:59:30.000Z", "one-off"))],
  ]);
  const metadata = await followCodexThread({ session, metadata: store.get("agent"), store, usage });
  assert.equal(metadata.threadId, SECOND);
  assert.deepEqual(store.get("agent"), { assistant: "codex", threadId: SECOND, name: "Icons" });
});

test("a new thread nobody typed into yet does not replace the current one", async (t) => {
  const { store, session, usage } = await setup(t, [
    [FIRST, rollout({ thread_source: "user" }, user("2026-12-25T10:57:42.041Z", "hello one"))],
    [SECOND, rollout({ thread_source: "user" }, user("2026-12-25T10:58:42.041Z", "<environment_context>\n  <cwd>/work</cwd>\n</environment_context>"))],
  ]);
  assert.equal((await followCodexThread({ session, metadata: store.get("agent"), store, usage })).threadId, FIRST);
});

test("a restart during the check keeps its own thread", async () => {
  const entries = { agent: { assistant: "codex", threadId: FIRST } };
  const store = { get: (id) => entries[id], set: async () => assert.fail("the restart must not be overwritten") };
  const usage = { currentCodexThread: async () => { entries.agent = { assistant: "codex", threadId: null }; return SECOND; } };
  const metadata = await followCodexThread({ session: { id: "agent", assistant: "codex", panePid: 1 }, metadata: { assistant: "codex", threadId: FIRST }, store, usage });
  assert.equal(metadata.threadId, null);
});
