// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { summarizeSubagent } from "../apps/server/subagents.js";

const line = (value) => JSON.stringify(value);
const user = (text) => line({ type: "user", timestamp: "2026-11-01T10:00:00Z", message: { content: text } });
const assistant = (content, stop_reason) => line({ type: "assistant", message: { content, stop_reason } });

test("a subagent is running until its last assistant message ends the turn", () => {
  const base = { meta: { description: "Fix", agentType: "general-purpose" }, id: "a1", mtimeMs: 1000, now: 2000 };
  const going = summarizeSubagent({ ...base, head: user("Fais X"), tail: [user("Fais X"), assistant([{ type: "text", text: "Je lis" }, { type: "tool_use", name: "Bash" }], "tool_use")].join("\n") });
  assert.equal(going.running, true);
  assert.equal(going.lastTool, "Bash");
  assert.equal(going.prompt, "Fais X");
  const done = summarizeSubagent({ ...base, head: user("Fais X"), tail: assistant([{ type: "text", text: "Fini" }], "end_turn") });
  assert.equal(done.running, false);
  assert.equal(done.lastText, "Fini");
  const stopped = summarizeSubagent({ ...base, head: user("Fais X"), tail: line({ type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }) });
  assert.equal(stopped.running, false);
  assert.equal(stopped.interrupted, true);
});
