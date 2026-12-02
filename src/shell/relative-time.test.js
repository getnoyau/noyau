// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { compactRelativeTime, sessionState } from "./relative-time.js";

const now = Date.parse("2026-11-26T12:00:00Z");
test("compactRelativeTime gives short labels by range", () => {
  assert.equal(compactRelativeTime("", now), "");
  assert.equal(compactRelativeTime("2026-11-26T11:59:40Z", now), "maintenant");
  assert.equal(compactRelativeTime("2026-11-26T11:56:00Z", now), "4 min");
  assert.equal(compactRelativeTime("2026-11-26T09:00:00Z", now), "3 h");
  assert.equal(compactRelativeTime("2026-11-23T12:00:00Z", now), "3 j");
  assert.match(compactRelativeTime("2026-10-01T12:00:00Z", now), /1 oct/);
  assert.equal(compactRelativeTime("2026-11-26T12:05:00Z", now), "maintenant");
});

test("sessionState folds subagents and hibernation", () => {
  assert.equal(sessionState({}), "available");
  assert.equal(sessionState({ agentStatus: { state: "available", subagents: 2 } }), "working");
  assert.equal(sessionState({ agentStatus: { state: "available", hibernated: true } }), "asleep");
  assert.equal(sessionState({ agentStatus: { state: "waiting", hibernated: true } }), "waiting");
});
