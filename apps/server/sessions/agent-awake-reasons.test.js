// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { canSleep, createAwakeReason } from "./agent-awake-reasons.js";

const ID = "noyau-claude-a";
const RULE = "─".repeat(40);
const input = (text) => [RULE, `❯ ${text}`, RULE, "  ? for shortcuts"].join("\n");

function reasonFor(changes = {}, entry = {}, options = {}) {
  const tmux = { captureStyled: async () => input(""), ...changes.tmux };
  const awakeReason = createAwakeReason({
    statusOf: async () => ({ state: "available" }),
    isOpen: () => false, isMoving: () => false, hasUnsent: () => false, isWaitedFor: () => false,
    hasSubagents: async () => false, hasCommands: async () => false, hasWakeup: async () => false,
    ...changes, tmux,
  });
  return awakeReason({ id: ID, panePid: 42 }, { assistant: "claude", name: "Docs", ...entry }, options);
}

test("an agent that nothing needs may sleep", async () => {
  assert.equal(await reasonFor(), null);
});

test("each protection keeps an agent awake", async () => {
  const kept = {
    core: [{}, { name: "Noyau" }],
    mission: [{}, { autonomy: { enabled: true, mission: { text: "Watch the queue" } } }],
    moving: [{ isMoving: () => true }],
    open: [{ isOpen: () => true }],
    unsent: [{ hasUnsent: () => true }],
    waiting: [{ isWaitedFor: () => true }],
    subagents: [{ hasSubagents: async () => true }],
    commands: [{ hasCommands: async (session) => session.panePid === 42 }],
    wakeup: [{ hasWakeup: async () => true }],
    working: [{ statusOf: async () => ({ state: "working" }) }],
    limited: [{ statusOf: async () => ({ state: "limited" }) }],
  };
  for (const [reason, [changes, entry]] of Object.entries(kept)) assert.equal(await reasonFor(changes, entry), reason, reason);
  assert.equal(await reasonFor({ statusOf: async () => ({ state: "waiting" }) }), "waiting", "a question or a menu on the screen");
  assert.equal(await reasonFor({ tmux: { captureStyled: async () => input("half a sentence") } }), "unsent", "typed in the terminal");
  assert.equal(await reasonFor({ tmux: { automaticQueues: new Map([[ID, 1]]) } }), "unsent", "a message waits for its turn");
  assert.equal(await reasonFor({ tmux: { waking: new Map([[ID, 1]]) } }), "moving");
});

test("our own lock is not a message being sent", async () => {
  const tmux = { submitQueues: new Map([[ID, 1]]) };
  assert.equal(await reasonFor({ tmux }), "unsent");
  assert.equal(await reasonFor({ tmux }, {}, { isLocked: true }), null);
});

test("out of memory, an open conversation sleeps, one with a draft does not", async () => {
  assert.equal(await reasonFor({ isOpen: () => true }, {}, { isUrgent: true }), null);
  assert.equal(await reasonFor({ isOpen: () => true, hasUnsent: () => true }, {}, { isUrgent: true }), "unsent");
});

test("a source that cannot be read keeps the agent awake", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  assert.equal(await reasonFor({ hasWakeup: async () => { throw new Error("ENOENT"); } }), "unknown");
});

test("Antigravity sleeps only when its conversation is known; other engines never do", async () => {
  assert.equal(canSleep({ assistant: "antigravity", conversationId: "c1" }), true);
  assert.equal(canSleep({ assistant: "antigravity" }), false);
  for (const assistant of ["shell", "claude-design", "copilot"]) assert.equal(await reasonFor({}, { assistant }), "engine");
  const tip = [RULE, "> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)", RULE, "? for shortcuts"].join("\n");
  assert.equal(await reasonFor({ tmux: { captureStyled: async () => tip } }, { assistant: "antigravity", conversationId: "c1" }), null, "the tip in its empty input is not a draft");
});
