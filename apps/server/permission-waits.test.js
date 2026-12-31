// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parsePanePrompt } from "./pane-prompt.js";
import { noteWait, PermissionWaits } from "./permission-waits.js";
import { summarizeCall } from "./tool-activity.js";

const ASKED_MS = Date.parse("2026-12-31T10:00:00Z");
const MINUTE_MS = 60_000;
const dialog = (command) => ["─".repeat(60), " Bash command", "", `   ${command}`, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"].join("\n");
const command = (id, text, extra = {}) => ({ id, kind: "command", name: "Bash", title: text, command: text, status: "running", at: ASKED_MS, endedAt: null, ...extra });

test("a command starts when its permission was last seen open, and only the one that is asked", () => {
  const calls = [command("w1", "npm run migrate"), command("w2", "npm run images")];
  const prompt = parsePanePrompt(dialog("npm run migrate"));
  noteWait(prompt, calls, ASKED_MS + MINUTE_MS);
  noteWait(prompt, calls, ASKED_MS + 5 * MINUTE_MS);
  const [migrate, images] = calls.map(summarizeCall);
  assert.deepEqual([migrate.at, migrate.startedAt], [ASKED_MS, ASKED_MS + 5 * MINUTE_MS]);
  assert.equal("startedAt" in images, false);
  // The call of another agent with the same number.
  assert.equal("startedAt" in summarizeCall({ ...calls[0], at: ASKED_MS + 1 }), false);
  // Ended before the screen was read again: never a start after the end.
  assert.equal(summarizeCall({ ...calls[0], status: "ok", endedAt: ASKED_MS + MINUTE_MS }).startedAt, ASKED_MS + MINUTE_MS);
});

test("a guess that the transcript cannot tell apart marks nothing", () => {
  const calls = [command("g1", "npm run a"), command("g2", "npm run b")];
  noteWait(parsePanePrompt(dialog("npm run other")), calls, ASKED_MS + MINUTE_MS);
  noteWait(null, calls, ASKED_MS + MINUTE_MS);
  assert.deepEqual(calls.map((call) => summarizeCall(call).startedAt), [undefined, undefined]);
});

test("an open question is followed until it closes, through an unreadable screen, with one reading at a time", async () => {
  const panes = [dialog("npm run ship"), "", dialog("npm run ship"), "✻ Working…"];
  let reads = 0;
  const calls = [command("f1", "npm run ship", { at: Date.now() - MINUTE_MS })];
  let closed;
  const isClosed = new Promise((resolve) => { closed = resolve; });
  const waits = new PermissionWaits({ readPane: async () => { const pane = panes[reads]; reads += 1; if (reads === panes.length) setImmediate(closed); return pane; }, readPrompt: parsePanePrompt, readCalls: async () => calls, pollMs: 1 });
  const alive = setTimeout(() => {}, 5_000);
  waits.follow("agent");
  waits.follow("agent");
  await isClosed;
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  clearTimeout(alive);
  assert.equal(reads, panes.length);
  assert.ok(Date.now() - summarizeCall(calls[0]).startedAt < 5_000);
  assert.equal(waits.followed.size, 0);
});

test("a screen that stays unreadable is not followed for ever", async () => {
  let reads = 0;
  const waits = new PermissionWaits({ readPane: async () => { reads += 1; return ""; }, readPrompt: parsePanePrompt, readCalls: async () => [], pollMs: 1 });
  waits.follow("agent");
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.equal(reads, 5);
  assert.equal(waits.followed.size, 0);
});
