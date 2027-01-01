// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { pendingBackgroundTasks } from "../apps/server/background-tasks.js";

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
