// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { deterministicCopilotPlan } from "./noyau-copilot.js";

const SESSIONS = [
  { id: "s1", name: "Media Studio - auto", assistant: "claude", agentStatus: { state: "available" }, activityAt: new Date(Date.now() - 35 * 60_000).toISOString() },
  { id: "s2", name: "Acme", assistant: "codex", agentStatus: { state: "working" }, activityAt: new Date().toISOString() },
  { id: "s3", name: "Vieil agent", assistant: "claude", agentStatus: { state: "available" }, activityAt: new Date(Date.now() - 60 * 60_000).toISOString() },
];

test("deterministicCopilotPlan planifie le switch de fournisseur sur l'agent actif", () => {
  const plan = deterministicCopilotPlan({ prompt: "switch l'agent en codex", sessions: SESSIONS, activeSessionId: "s1" });
  assert.equal(plan.requiresConfirm, true);
  assert.equal(plan.actions[0].type, "switch_engine");
  assert.equal(plan.actions[0].sessionId, "s1");
  assert.equal(plan.actions[0].target, "codex");
});

test("deterministicCopilotPlan cible les agents inactifs > 20 min sans toucher aux actifs", () => {
  const plan = deterministicCopilotPlan({ prompt: "ferme les agents inactifs depuis 20 min", sessions: SESSIONS });
  assert.equal(plan.requiresConfirm, true);
  assert.equal(plan.actions[0].type, "archive_idle");
  assert.deepEqual(plan.actions[0].sessionIds, ["s1", "s3"]);
});

test("deterministicCopilotPlan relaie une demande à un autre agent nommé", () => {
  const plan = deterministicCopilotPlan({ prompt: "demande à Acme de vérifier le build", sessions: SESSIONS });
  assert.equal(plan.requiresConfirm, false);
  assert.equal(plan.actions[0].type, "send_agent");
  assert.equal(plan.actions[0].targetId, "s2");
  assert.match(plan.actions[0].message, /vérifier le build/);
});
