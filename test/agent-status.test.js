// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentStatus, paneAgentState } from "../apps/server/agent-status.js";

test("agent status prioritizes prompts, then fresh hooks", () => {
  const now = Date.parse("2026-08-25T10:00:00.000Z");
  const session = { assistant: "codex", activityAt: "2026-08-25T09:59:58.000Z" };
  assert.equal(agentStatus(session, {}, true, now).state, "waiting");
  assert.equal(agentStatus(session, { agentState: "waiting", agentStateUpdatedAt: "2026-08-25T09:59:30.000Z" }, false, now).state, "waiting");
  assert.equal(agentStatus(session, { agentState: "working", agentStateUpdatedAt: "2026-08-25T09:59:30.000Z" }, false, now).state, "working");
  // End hook never received: the stale state must not freeze the agent on "Travail".
  assert.equal(agentStatus(session, { agentState: "working", agentStateUpdatedAt: "2026-08-25T09:50:00.000Z" }, false, now).state, "working");
  assert.equal(agentStatus({ ...session, activityAt: "2026-08-25T09:30:00.000Z" }, { agentState: "working", agentStateUpdatedAt: "2026-08-25T09:50:00.000Z" }, false, now).state, "available");
  assert.equal(agentStatus({ ...session, activityAt: "2026-08-25T09:58:00.000Z" }, { agentState: "working", agentStateUpdatedAt: "2026-08-25T09:59:30.000Z" }, false, now).state, "available");
});

test("pane content decides between working and idle", () => {
  assert.equal(paneAgentState("Thinking…\n  Esc to interrupt"), "working");
  assert.equal(paneAgentState("✻ Doing… (2m 52s · thought for 6s)\n❯\n  ⏵⏵ bypass permissions on (shift+tab to"), "working");
  assert.equal(paneAgentState("● Bash(npm test)\n  ⎿  Running…\n\n  ⏵⏵ bypass permissions on"), "working");
  assert.equal(paneAgentState("─ Worked for 11m 56s ─\n\n› Ask Codex to do anything\n\n  gpt-5.6-sol high · ~/projects/orbit"), "available");
  assert.equal(paneAgentState("❯\n  ? for shortcuts"), "available");
  assert.equal(paneAgentState("  ⏵⏵ bypass permissions on (shift+tab to cycle)"), null);
  assert.equal(paneAgentState("build output only"), null);
  assert.equal(paneAgentState("   "), null);
});

test("half-typed prompt without execution: the agent stays available", () => {
  const pane = [
    "  Compilation : npx gulp css exécuté avec succès.",
    "──────",
    "> tu peux faire",
    "──────",
    "                                                     Gemini 3.7 Flash · high",
  ].join("\n");
  assert.equal(paneAgentState(pane), null);
  const session = { assistant: "antigravity", activityAt: new Date().toISOString() };
  assert.equal(agentStatus(session, {}, false, Date.now(), pane).state, "available");
});

test("a Claude sign-in screen is a sign-in to do, never a reply to give nor work in progress", () => {
  const session = { assistant: "claude", activityAt: new Date(1_000).toISOString() };
  const code = " Browser didn't open? Use the URL below to sign in\nhttps://claude.ai/oauth/authorize?code=true\n Paste code here if prompted >\n Esc to cancel";
  const expired = "⏺ Login expired · Please run /login\n❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle)";
  for (const screen of [code, expired]) assert.equal(agentStatus(session, {}, true, 2_000, screen).label, "Sign-in required");
  const relaunched = { claudeAuthRecoveredAt: new Date(1_500).toISOString() };
  assert.equal(agentStatus(session, relaunched, false, 2_000, expired).state, "available", "the old message still on screen");
  assert.equal(agentStatus(session, relaunched, false, 2_000, code).label, "Sign-in required");
});
