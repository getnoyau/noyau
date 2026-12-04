// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { phaseTimer, slowSummary } from "./conversation-timing.js";

test("a too-slow secondary read returns its fallback value without holding up the reading", async () => {
  const timer = phaseTimer();
  const started = Date.now();
  const pane = await timer.bounded("pane", new Promise((resolve) => setTimeout(() => resolve("tard"), 500)), 30, "");
  assert.equal(pane, "");
  assert.ok(Date.now() - started < 300);
  assert.equal(await timer.bounded("subagents", Promise.reject(new Error("x")), 100, []).then((v) => v.length), 0);
  assert.equal(await timer.step("transcript", Promise.resolve(42)), 42);
  const header = timer.header();
  assert.match(header, /^pane;dur=[\d.]+;desc="deadline exceeded", subagents;dur=[\d.]+, transcript;dur=[\d.]+, total;dur=[\d.]+$/);
  assert.match(slowSummary(timer.phases(), 3200), /^3200 ms \(pane \d+\+, subagents \d+, transcript \d+\)$/);
});
