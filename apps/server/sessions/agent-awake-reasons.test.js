// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createAwakeReason } from "./agent-awake-reasons.js";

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

test("a source that cannot be read keeps the agent awake", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  assert.equal(await reasonFor({ hasWakeup: async () => { throw new Error("ENOENT"); } }), "unknown");
});
