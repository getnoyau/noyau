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

test("paneAgentState keeps a Codex usage limit under the newer model footer", () => {
  const rule = "─".repeat(40);
  const limited = [
    "■ You’ve hit your usage limit. Upgrade to Pro",
    "(https://chatgpt.com/explore/pro), visit",
    "https://chatgpt.com/settings/usage to purchase",
    "more credits or try again at Dec 11th, 2026 11:50",
    "AM.",
    "",
    rule,
    "› Ask Codex to do anything",
    rule,
    "  GPT-6.2-Sol medium · ~/projects/app · Read ~/…",
    "  ← for agents          ⚠ 2 warnings · f2 to view",
  ].join("\n");
  assert.equal(paneAgentState(limited), "limited");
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

test("paneAgentState detects Antigravity third-party quota error and clears after model switch", () => {
  const limited = [
    "⚠ Third-party quota reached. Please switch to Gemini models or upgrade your subscription to increase your limits. Resets in 132h37m50s.",
    "Error ID: 606ec536-437c-46d0-aafa-234d401a70c5-3",
    "──────",
    "> ",
    "──────",
    "? for shortcuts                     Claude Opus 5.5 · medium",
  ].join("\n");
  assert.equal(paneAgentState(limited), "limited");
  const switched = [
    "⚠ Third-party quota reached. Please switch to Gemini models or upgrade your subscription to increase your limits. Resets in 132h37m50s.",
    "Error ID: 606ec536-437c-46d0-aafa-234d401a70c5-3",
    "> /model",
    "  Model set to Gemini 4 Neon (Medium)",
    "──────",
    "> ",
    "──────",
    "? for shortcuts                     Gemini 4 Neon · medium",
  ].join("\n");
  assert.equal(paneAgentState(switched), "available");
});

const CLAUDE_IDLE = ["", "─".repeat(40), "❯ ", "─".repeat(40), "  ⏵⏵ bypass permissions on (shift+tab to cycle)"];

test("Claude's warning before a limit is not a limit", () => {
  for (const warning of [
    ["  You've used 82% of your session limit · resets 3am (Europe/Paris)"],
    ["  You've used 82% of your weekly", "  limit · resets Nov 29, 9pm (Europe/Paris)"],
    ["  You’ve used 95% of your 5-hour limit · resets 8pm"],
    ["  82% used · resets 3am"],
  ]) {
    assert.notEqual(paneAgentState(["● Done.", ...warning, ...CLAUDE_IDLE].join("\n")), "limited", warning.join(" "));
    assert.notEqual(paneAgentState(["● Done.", ...CLAUDE_IDLE, ...warning].join("\n")), "limited", warning.join(" "));
  }
});

test("limit words in a reply, a command or its output are not a limit", () => {
  for (const line of [
    "● The banner says usage limit reached when the pane shows resource_exhausted.",
    "  ⎿  apps/server/inbox.js:24: text: \"Usage limit reached.\"",
    "  ⎿  $ rg \"you've hit your limit|limit resets at|continue automatically at\"",
    "     \"⚠ Third-party quota reached. Please switch to Gemini models\",",
    "  origin/main:apps/web/src/quota.js:1:const P = /individual quota reached|resource_exhausted/i;",
    "  ⎿  You've hit your fast limit · resets in 12m",
  ]) assert.notEqual(paneAgentState([line, ...CLAUDE_IDLE].join("\n")), "limited", line);
});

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
