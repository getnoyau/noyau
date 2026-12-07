// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pendingBackgroundTasks, readPendingBackgroundTasks } from "../apps/server/background-tasks.js";

const at = (minute) => `2026-12-07T11:${String(minute).padStart(2, "0")}:00.000Z`;
const now = Date.parse(at(40));
const launch = (id, minute, name = "Bash") => JSON.stringify({ type: "assistant", timestamp: at(minute), message: { content: [{ type: "tool_use", id, name, input: { command: "npm test", run_in_background: true } }] } });
const notice = (id) => `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n</task-notification>`;
const userNotice = (id, minute) => JSON.stringify({ type: "user", timestamp: at(minute), message: { role: "user", content: notice(id) } });
const queuedNotice = (id, minute) => JSON.stringify({ type: "attachment", timestamp: at(minute), attachment: { type: "queued_command", prompt: notice(id) } });

test("a background command keeps the agent busy until its notification, as a turn or a queued command", () => {
  assert.deepEqual(pendingBackgroundTasks([launch("toolu_a", 28)], { now }), ["toolu_a"]);
  assert.deepEqual(pendingBackgroundTasks([launch("toolu_a", 28), userNotice("toolu_a", 32)], { now }), []);
  assert.deepEqual(pendingBackgroundTasks([launch("toolu_a", 28), queuedNotice("toolu_a", 32), launch("toolu_b", 33)], { now }), ["toolu_b"]);
});

test("subagents, foreground calls, stale launches and an assistant quoting a notification do not count", () => {
  const foreground = JSON.stringify({ type: "assistant", timestamp: at(30), message: { content: [{ type: "tool_use", id: "toolu_f", name: "Bash", input: { command: "ls" } }] } });
  const quoting = JSON.stringify({ type: "assistant", timestamp: at(31), message: { content: [{ type: "text", text: notice("toolu_a") }] } });
  assert.deepEqual(pendingBackgroundTasks([launch("toolu_s", 30, "Agent"), foreground, "not json", ""], { now }), []);
  assert.deepEqual(pendingBackgroundTasks([launch("toolu_a", 28), quoting], { now }), ["toolu_a"]);
  assert.deepEqual(pendingBackgroundTasks([launch("toolu_old", 28)], { now: now + 3 * 3600_000 }), []);
});

test("reads the transcript file", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-bg-"));
  try {
    const file = path.join(dir, "t.jsonl");
    await fs.writeFile(file, `${launch("toolu_a", 28)}\n${launch("toolu_b", 29)}\n${userNotice("toolu_a", 30)}\n`);
    assert.deepEqual(await readPendingBackgroundTasks(file, { now }), ["toolu_b"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
