// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { paneAgentState } from "./agent-status.js";

const CLAUDE_IDLE = ["", "─".repeat(40), "❯ ", "─".repeat(40), "  ⏵⏵ bypass permissions on (shift+tab to cycle)"];

test("real limit notices are still found", () => {
  for (const line of [
    "  ⎿  You've hit your 5-hour limit · resets 8pm (Europe/Paris)",
    "  ⎿  You've hit your session limit · resets 3am",
    "  ⎿  5-hour limit reached ∙ resets 3pm",
    "  ⎿  Claude AI usage limit reached",
    "  ⎿  Claude usage limit reached. Your limit will reset at 3pm.",
    "  _  You've hit your 5-hour limit _ resets 8pm (Europe/Paris)",
    "  _  You_ve hit your weekly limit _ resets Nov 29, 9pm",
    "_ Third-party quota reached. Please switch to Gemini models.",
    "⚠ Individual quota reached. Resets in 2h.",
    "⚠ Agent execution error: RESOURCE_EXHAUSTED (code 429)",
  ]) assert.equal(paneAgentState([line, ...CLAUDE_IDLE].join("\n")), "limited", line);
});
