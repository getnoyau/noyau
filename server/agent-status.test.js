// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { paneAgentState, withSubagents } from "./agent-status.js";

test("withSubagents keeps agent in working state while background subagents run", () => {
  const result = withSubagents({ state: "available", label: "Disponible" }, [{ running: true }, { running: false }, { running: true }]);
  assert.equal(result.state, "working");
  assert.equal(result.label, "Attend ses sous-agents");
  assert.equal(result.subagents, 2);
});

test("paneAgentState detects Antigravity running commands and background tasks", () => {
  assert.equal(paneAgentState("○ Running (npm test)\n>\n"), "working");
  assert.equal(paneAgentState("  npm test running\n>\n" + "\n".repeat(25)), "working");
  assert.equal(paneAgentState("  ⣟  Running command...\n>\n"), "working");
  assert.equal(paneAgentState("1 background task running\n>\n"), "working");
  assert.equal(paneAgentState("The server is running\n>\n"), null);
});
