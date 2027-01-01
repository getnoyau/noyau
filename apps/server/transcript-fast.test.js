// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mayHoldMessage, parseTranscriptLine } from "./transcript-events.js";
import { transcriptEntries, clearConversationCache } from "./agent-conversation.js";

const at = (i) => new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString();
const user = (i, text = `Question ${i}`) => JSON.stringify({ type: "user", timestamp: at(i), message: { role: "user", content: text } });
const answer = (i, text = `Answer ${i}`) => JSON.stringify({ type: "assistant", timestamp: at(i), message: { role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn" } });
const toolUse = (i) => JSON.stringify({ type: "assistant", timestamp: at(i), message: { role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command: "ls" } }] } });
const toolResult = (i, size = 1000) => JSON.stringify({ type: "user", timestamp: at(i), message: { role: "user", content: [{ tool_use_id: `t${i}`, type: "tool_result", content: [{ type: "image", source: { data: "x".repeat(size) } }] }] } });
const agentMap = { transcriptEntries: async () => [] };

function tempFile(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-transcript-fast-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "chat.jsonl");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

test("mayHoldMessage never rejects a line parseTranscriptLine keeps", () => {
  const lines = {
    claude: [user(1), answer(2), toolUse(3), toolResult(4),
      JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: "array text" }] } }),
      JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: "queued while working" } }),
      JSON.stringify({ type: "user", message: { role: "user", content: [{ tool_use_id: "t", type: "tool_result", content: "plain string output" }] } })],
    codex: [
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] } }),
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "done" }] } }),
      JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "exec", arguments: "{\"cmd\":\"user assistant\"}" } })],
    antigravity: [
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>go</USER_REQUEST>" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "ok" }),
      JSON.stringify({ type: "GENERIC", content: "user assistant" })],
  };
  let kept = 0, skipped = 0;
  for (const [assistant, list] of Object.entries(lines)) {
    for (const line of list) {
      const entry = parseTranscriptLine(line, assistant);
      if (entry) { kept++; assert.equal(mayHoldMessage(Buffer.from(line), assistant), true, line); assert.equal(mayHoldMessage(line, assistant), true, line); }
      else if (!mayHoldMessage(Buffer.from(line), assistant)) skipped++;
    }
  }
  assert.ok(kept >= 7 && skipped >= 3, `kept ${kept}, skipped ${skipped}`);
  assert.equal(mayHoldMessage(toolResult(1), "unknown-engine"), true, "an unknown engine is never filtered");
});

test("transcriptEntries serves an unchanged file from memory and parses only what was appended", async (t) => {
  const file = tempFile(t, [user(1), answer(2), toolUse(3), toolResult(3)]);
  clearConversationCache();
  const first = await transcriptEntries(file, "claude", agentMap);
  assert.deepEqual(first.map((entry) => entry.text), ["Question 1", "Answer 2"]);
  assert.equal(await transcriptEntries(file, "claude", agentMap), first, "same size and mtime: the cached array itself");
  fs.appendFileSync(file, `${toolUse(4)}\n${answer(5)}\n${user(6).slice(0, 20)}`);
  const followed = await transcriptEntries(file, "claude", agentMap);
  assert.deepEqual(followed.map((entry) => entry.text), ["Question 1", "Answer 2", "Answer 5"], "a half-written line waits for its newline");
  fs.appendFileSync(file, `${user(6).slice(20)}\n`);
  const completed = await transcriptEntries(file, "claude", agentMap);
  assert.deepEqual(completed.map((entry) => entry.text), ["Question 1", "Answer 2", "Answer 5", "Question 6"]);
});

test("transcriptEntries rereads a file replaced or truncated in place", async (t) => {
  const file = tempFile(t, [user(1), answer(2)]);
  clearConversationCache();
  await transcriptEntries(file, "claude", agentMap);
  fs.writeFileSync(file, `${user(9)}\n`);
  assert.deepEqual((await transcriptEntries(file, "claude", agentMap)).map((entry) => entry.text), ["Question 9"]);
});
