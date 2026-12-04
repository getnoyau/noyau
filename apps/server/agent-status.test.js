// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { paneAgentState, withSubagents } from "./agent-status.js";

test("withSubagents keeps agent in working state while background subagents run", () => {
  const result = withSubagents({ state: "available", label: "Disponible" }, [{ running: true }, { running: false }, { running: true }]);
  assert.equal(result.state, "working");
  assert.equal(result.label, "Waiting for its subagents");
  assert.equal(result.subagents, 2);
});

test("paneAgentState detects Antigravity running commands and background tasks", () => {
  assert.equal(paneAgentState("○ Running (npm test)\n>\n"), "working");
  assert.equal(paneAgentState("  npm test running\n>\n" + "\n".repeat(25)), "working");
  assert.equal(paneAgentState("  ⣟  Running command...\n>\n"), "working");
  assert.equal(paneAgentState("1 background task running\n>\n"), "working");
  assert.equal(paneAgentState("──────\n> \n──────\n  ● [08:19:52] cd .noyau-worktrees/clie... running\n? for shortcuts                     Gemini 4 Neon · medium\n"), "working");
  assert.equal(paneAgentState("──────\n> \n──────\n? for shortcuts        Gemini 4 Neon · medium · 1 task(s) · /tasks\n"), "working");
  assert.equal(paneAgentState("──────\n> esc to cancel\n──────\n? for shortcuts                     Gemini 4 Neon · medium\n"), "available");
  assert.equal(paneAgentState("The server is running\n>\n"), null);
});

test("text pasted into Claude's input box does not count as a running turn", () => {
  const held = ["● Voilà la marche à suivre.", "✻ Crunched for 10s · done 23:45", "     Removed 1 invisible character · review and press Enter to send", "─── ↑ 66 more ─────────────", "  Mis à jour (3 m · par toi)", "  ✻ Publication…", "  esc to cancel", "─".repeat(40), "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");
  assert.notEqual(paneAgentState(held), "working");
  const working = ["✻ Publishing… (12s · esc to interrupt)", "─".repeat(40), "❯ ", "─".repeat(40), "  ⏵⏵ bypass permissions on"].join("\n");
  assert.equal(paneAgentState(working), "working");
});
