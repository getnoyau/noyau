// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { conversationEvents, mayHoldMessage, parseTranscriptLine } from "./transcript-events.js";
import { readConversationTail, tailBudget } from "./conversation-tail.js";
import { transcriptEntries, clearConversationCache } from "./agent-conversation.js";
import { readToolLog, clearToolLogs } from "./tool-activity.js";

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

test("readConversationTail stops at its byte budget instead of walking the whole file", async (t) => {
  // Two human turns at the very start, then ~6 MB of tool traffic: the old reader walked all of it looking for 20 turns.
  const lines = [user(0), answer(1)];
  for (let i = 2; i < 600; i++) lines.push(toolUse(i), toolResult(i, 10_000));
  lines.push(user(700), answer(701));
  const file = tempFile(t, lines);
  const bounded = await readConversationTail(file, "claude", { perRole: 20, maxBytes: 1024 * 1024, chunkBytes: 64 * 1024 });
  assert.deepEqual(bounded.map((entry) => entry.text), ["Question 700", "Answer 701"]);
  assert.equal(bounded.partial, true, "the unread start is announced");
  const whole = await readConversationTail(file, "claude", { perRole: 20, chunkBytes: 64 * 1024 });
  assert.deepEqual(whole.map((entry) => entry.text), ["Question 0", "Answer 1", "Question 700", "Answer 701"]);
  assert.equal(whole.partial, false);
  assert.ok(tailBudget(20) < tailBudget(50) && tailBudget(50) < tailBudget(200), "a deeper scroll gets a larger budget");
});

test("readConversationTail keeps a last line written without its newline and skips giant lines", async (t) => {
  const file = tempFile(t, [user(1), answer(2), JSON.stringify({ type: "user", message: { role: "user", content: "y".repeat(300_000) } }), answer(3)]);
  fs.appendFileSync(file, user(4));
  const entries = await readConversationTail(file, "claude", { chunkBytes: 4096, maxLineBytes: 100_000 });
  assert.deepEqual(entries.map((entry) => entry.text), ["Question 1", "Answer 2", "Answer 3", "Question 4"]);
});

test("readConversationTail re-reads unfiltered when the filter finds nothing", async (t) => {
  // Spaced JSON carries no compact marker: the reader must still find the messages.
  const spaced = (role, text) => JSON.stringify({ type: role, message: { role, content: [{ type: "text", text }] } }, null, 0).replace(/":"/g, '": "');
  const file = tempFile(t, [spaced("user", "spaced question"), spaced("assistant", "spaced answer")]);
  const entries = await readConversationTail(file, "claude");
  assert.deepEqual(entries.map((entry) => entry.text), ["spaced question", "spaced answer"]);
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

test("concurrent opens of one transcript share a single read", async (t) => {
  const file = tempFile(t, [user(1), answer(2), toolUse(3), toolResult(3)]);
  clearConversationCache();
  clearToolLogs();
  const opens = await Promise.all(Array.from({ length: 8 }, () => transcriptEntries(file, "claude", agentMap)));
  for (const entries of opens) assert.equal(entries, opens[0]);
  fs.appendFileSync(file, `${toolUse(4)}\n${toolResult(4)}\n`);
  const logs = await Promise.all(Array.from({ length: 8 }, () => readToolLog(file, "claude")));
  assert.equal(new Set(logs).size, 1);
  const ids = logs[0].list().map((call) => call.id);
  assert.deepEqual(ids, [...new Set(ids)], "no call appended twice by racing readers");
  assert.ok(ids.includes("t4"));
});

test("a 60 MB transcript opens in well under a second, cold or warm", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-transcript-big-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "big.jsonl");
  const block = [];
  for (let i = 0; i < 40; i++) block.push(toolUse(i), toolResult(i, 40_000));
  const chunk = block.join("\n") + "\n";
  const fd = fs.openSync(file, "w");
  fs.writeSync(fd, `${user(0)}\n${answer(1)}\n`);
  while (fs.fstatSync(fd).size < 60 * 1024 * 1024) fs.writeSync(fd, chunk);
  fs.writeSync(fd, `${user(2)}\n${answer(3)}\n`);
  fs.closeSync(fd);
  clearConversationCache();
  let start = performance.now();
  const cold = await transcriptEntries(file, "claude", agentMap);
  const coldMs = performance.now() - start;
  start = performance.now();
  await transcriptEntries(file, "claude", agentMap);
  const warmMs = performance.now() - start;
  assert.deepEqual(cold.slice(-2).map((entry) => entry.text), ["Question 2", "Answer 3"]);
  assert.equal(cold.partial, true);
  // Generous bounds for a loaded CI machine; the bench script reports the real figures.
  assert.ok(coldMs < 1500, `cold ${coldMs.toFixed(0)} ms`);
  assert.ok(warmMs < 50, `warm ${warmMs.toFixed(1)} ms`);
});

test("Claude progress updates written as thinking blocks show in the conversation", () => {
  const line = JSON.stringify({ type: "assistant", timestamp: at(1), thinkingDisplay: "updates", message: { role: "assistant", content: [{ type: "thinking", thinking: "Moving to keyed strings." }] } });
  assert.equal(mayHoldMessage(line, "claude"), true);
  const event = parseTranscriptLine(line, "claude");
  assert.equal(event.text, "Moving to keyed strings.");
  assert.equal(event.role, "assistant");
  const hidden = JSON.stringify({ type: "assistant", timestamp: at(2), message: { role: "assistant", content: [{ type: "thinking", thinking: "private reasoning" }, { type: "text", text: "Done." }] } });
  assert.equal(parseTranscriptLine(hidden, "claude").text, "Done.");
});

test("Codex send_message_to_user_async mid-turn messages appear immediately in conversation", () => {
  const line = JSON.stringify({
    type: "response_item",
    timestamp: at(3),
    payload: {
      type: "function_call",
      name: "send_message_to_user_async",
      arguments: JSON.stringify({ message: "Please unlock the Mac keychain." }),
    },
  });
  assert.equal(mayHoldMessage(line, "codex"), true);
  const event = parseTranscriptLine(line, "codex");
  assert.equal(event.role, "assistant");
  assert.equal(event.text, "Please unlock the Mac keychain.");
  assert.equal(event.final, true);
});

test("a refused or cut-off turn still shows as the reply that ends the turn", () => {
  const stopped = (stop_reason) => parseTranscriptLine(JSON.stringify({ type: "assistant", timestamp: at(2), message: { role: "assistant", content: [{ type: "text", text: "Partial" }], stop_reason } }), "claude");
  for (const reason of ["end_turn", "stop_sequence", "refusal", "max_tokens", "model_context_window_exceeded", "schema_enforcement_failed"]) {
    const events = conversationEvents([parseTranscriptLine(user(1), "claude"), stopped(reason)]);
    assert.deepEqual(events.filter((event) => event.direction === "out").map((event) => [event.text, event.final]), [["Partial", true]], reason);
  }
  for (const reason of ["tool_use", "pause_turn"]) assert.equal(stopped(reason).final, false, reason);
});
