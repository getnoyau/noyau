// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { codexPaneQuotaExhausted, paneQuotaError, paneEngineError } from "./agent-conversation.js";
import { antigravityUserText } from "./handover.js";

test("Antigravity hides English and legacy French handover requests", () => {
  assert.equal(antigravityUserText("<USER_REQUEST>Prepare a handover to Codex.</USER_REQUEST>"), "");
  assert.equal(antigravityUserText("<USER_REQUEST>Prépare passation vers Codex.</USER_REQUEST>"), "");
  assert.equal(antigravityUserText("<USER_REQUEST>Prépare la prochaine version.</USER_REQUEST>"), "Prépare la prochaine version.");
});

test("paneEngineError classifies model catalog, subscription, and auth errors", () => {
  assert.deepEqual(
    paneEngineError('■ {"type":"error","status":400,"error":{"message":"The \'gpt-6.1-terra\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found","subreason":"model_not_in_accessible_catalog"}}'),
    { kind: "model_unsupported" },
  );
  assert.deepEqual(
    paneEngineError("Error: Your subscription has expired. Please renew to continue."),
    { kind: "subscription" },
  );
  assert.deepEqual(
    paneEngineError('Error: {"error":{"code":"token_expired","message":"Session expired"}}'),
    { kind: "auth" },
  );
  assert.equal(paneEngineError('› "model_not_in_accessible_catalog"\nOK'), null);
  assert.equal(paneEngineError("Le bug vient de model_not_in_accessible_catalog dans la discussion.\nPrêt."), null);
});

test("codexPaneQuotaExhausted detects Codex usage limit banner", () => {
  assert.equal(codexPaneQuotaExhausted("You've hit your usage limit. Try again at 5:00 PM."), true);
  assert.equal(codexPaneQuotaExhausted("› You've hit your usage limit. Try again at 5:00 PM."), false);
});

test("paneQuotaError extracts Antigravity third-party quota message and clears after a new command", () => {
  const active = [
    "⚠ Third-party quota reached. Please switch to",
    "Gemini models or upgrade your subscription to",
    "increase your limits. Resets in 132h37m50s.",
    "Error ID: 606ec536-437c-46d0-aafa-234d401a70c5-3",
    "> ",
  ].join("\n");
  assert.equal(
    paneQuotaError(active),
    "Third-party quota reached. Please switch to Gemini models or upgrade your subscription to increase your limits. Resets in 132h37m50s.",
  );
  assert.equal(paneQuotaError(`${active}\n> /model\n  Model set to Gemini 4 Neon`), null);
  assert.equal(paneQuotaError("> Third-party quota reached."), null);
  assert.equal(paneQuotaError("● The log shows resource_exhausted, then individual quota reached.\n> "), null);
  assert.equal(paneQuotaError("⚠ Agent execution error: RESOURCE_EXHAUSTED (code 429)\n> "), "Agent execution error: RESOURCE_EXHAUSTED (code 429)");
});

test("readAgentConversation reads further back as the client scrolls up, then keeps following the end", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { readAgentConversation, clearConversationCache } = await import("./agent-conversation.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-conversation-depth-"));
  try {
    const file = path.join(dir, "chat.jsonl");
    const line = (i) => JSON.stringify(i % 2
      ? { type: "assistant", timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), message: { role: "assistant", content: [{ type: "text", text: `Answer ${i}` }] } }
      : { type: "user", timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), message: { role: "user", content: `Question ${i}` } });
    // 600 messages padded with large tool output so the tail reader has to stop well before the start.
    const pad = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(30_000) }] } });
    fs.writeFileSync(file, Array.from({ length: 600 }, (_, i) => `${pad}\n${line(i)}`).join("\n") + "\n");
    const options = { handover: { claudeFile: async () => file }, agentMap: { transcriptEntries: async () => [] } };
    const metadata = { assistant: "claude", agentSessionId: "chat", cwd: dir };
    clearConversationCache();
    const first = await readAgentConversation(metadata, options);
    assert.equal(first.messages.at(-1).text, "Answer 599");
    assert.ok(first.messages.length >= 20 && first.messages.length < 100, `first read stays small (${first.messages.length})`);
    assert.equal(first.more, true);
    const deeper = await readAgentConversation(metadata, { ...options, depth: 50 });
    assert.ok(deeper.messages.length > first.messages.length, "a larger depth reads older messages");
    assert.equal(deeper.messages.at(-1).text, "Answer 599");
    fs.appendFileSync(file, `${line(600)}\n`);
    const followed = await readAgentConversation(metadata, { ...options, depth: 50 });
    assert.equal(followed.messages.at(-1).text, "Question 600");
    assert.equal(followed.messages.length, deeper.messages.length + 1, "the deeper tail is kept while new lines arrive");
    const full = await readAgentConversation(metadata, { ...options, depth: 200 });
    assert.equal(full.messages.length, 200);
    assert.equal(full.more, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("readMessagesAroundPin finds a pinned message far behind the 200 messages the conversation loads", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { readMessagesAroundPin, readAgentConversation, clearConversationCache } = await import("./agent-conversation.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-conversation-pin-"));
  try {
    const file = path.join(dir, "chat.jsonl");
    const at = (i) => Date.UTC(2026, 0, 1, 0, 0, i);
    const line = (i) => JSON.stringify({ type: i % 2 ? "assistant" : "user", timestamp: new Date(at(i)).toISOString(), message: { role: i % 2 ? "assistant" : "user", content: i % 2 ? [{ type: "text", text: `Answer ${i}` }] : `Question ${i}` } });
    const pad = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(10_000) }] } });
    fs.writeFileSync(file, Array.from({ length: 1000 }, (_, i) => `${pad}\n${line(i)}`).join("\n") + "\n");
    const options = { handover: { claudeFile: async () => file }, agentMap: { transcriptEntries: async () => [] } };
    const metadata = { assistant: "claude", agentSessionId: "chat", cwd: dir };
    const pin = { id: `msg-out-199-${at(301)}`, at: at(301), direction: "out", preview: "Answer 301" };
    clearConversationCache();
    assert.ok(!(await readAgentConversation(metadata, { ...options, depth: 200 })).messages.some((message) => message.at === pin.at));
    const found = await readMessagesAroundPin(metadata, pin, options);
    assert.equal(found.length, 21);
    assert.equal(found[10].text, "Answer 301");
    assert.equal(found[0].text, "Answer 291");
    const first = await readMessagesAroundPin(metadata, { id: "x", at: at(0), direction: "in", preview: "Question 0" }, options);
    assert.equal(first[0].text, "Question 0");
    assert.deepEqual(await readMessagesAroundPin(metadata, { ...pin, at: at(301) + 1 }, options), [], "really gone");
    const stored = { ...metadata, conversationHistory: [{ direction: "out", text: "Before the switch", at: new Date(5).toISOString() }] };
    assert.equal((await readMessagesAroundPin(stored, { id: "y", at: 5, direction: "out", preview: "Before the switch" }, options))[0].text, "Before the switch");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
