// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { autoModeRules } from "../../packages/shared/agent-guardrails.js";
import { agentGuardrails, blockedToolCall, claudeGuardrailSettings, decodeConfig } from "./agent-guardrails.js";

const NOW = Date.parse("2026-12-17T10:00:00Z");

test("guardrails per preset: auto blocks secrets and dangerous commands, free blocks nothing, a grant lifts secrets", () => {
  const project = { permissionPreset: "auto", agentSecrets: "ask", finishRules: { tests: true } };
  assert.deepEqual(agentGuardrails({ agent: {}, project, now: NOW }), { preset: "auto", secrets: true, danger: true, rules: { tests: true, build: false, version: false, commands: [] }, autoMode: autoModeRules(null), nativeAuto: true });
  const free = agentGuardrails({ agent: { permissionPreset: "free" }, project, now: NOW });
  assert.equal(free.secrets, false);
  assert.equal(free.danger, false);
  assert.equal(free.rules.tests, false);
  assert.equal(agentGuardrails({ agent: { secretAccessUntil: NOW + 1000 }, project, now: NOW }).secrets, false);
  assert.equal(agentGuardrails({ agent: { secretAccessUntil: NOW - 1 }, project, now: NOW }).secrets, true, "an expired grant protects again");
  assert.equal(agentGuardrails({ agent: {}, project: { ...project, agentSecrets: "allow" }, now: NOW }).secrets, false);
});

test("blocked tool calls: secrets by path or command, dangerous commands, and what stays allowed", () => {
  const secrets = { secrets: true };
  for (const command of ["cat .env", "cat ./apps/.env.local", "grep KEY /srv/app/.env", "cat ~/.ssh/id_ed25519", "ls /home/me/.ssh", "cat .data/access-token", "cp release-keys/upload.jks /tmp", "cv-secret get GITHUB", "node scripts/noyau-agent.mjs vault inject api key KEY"]) {
    assert.match(blockedToolCall("Bash", { command }, secrets) || "", /protects secrets/, command);
  }
  for (const command of ["cat .env.example", "npm run build", "git status", "echo environment", "cat src/env.js", "ls data/"]) {
    assert.equal(blockedToolCall("Bash", { command }, secrets), null, command);
  }
  assert.match(blockedToolCall("Read", { file_path: "/srv/app/.env" }, secrets), /noyau-secrets\.mjs/);
  assert.match(blockedToolCall("Edit", { file_path: "/srv/app/.data/projects.json" }, secrets), /protects secrets/);
  assert.equal(blockedToolCall("Grep", { pattern: "\\.env", path: "src" }, secrets), null, "searching for the text .env is not reading it");
  assert.equal(blockedToolCall("Read", { file_path: "/srv/app/.env" }, { secrets: false, danger: true }), null);

  const danger = { danger: true };
  for (const command of ["rm -rf /", "rm -rf ~", "sudo rm -fr / ", "rm -rf $HOME", "git push --force origin main", "git push -f", "tmux kill-server"]) {
    assert.ok(blockedToolCall("Bash", { command }, danger), command);
  }
  for (const command of ["rm -rf ./dist", "rm -rf /tmp/build", "git push --force-with-lease origin feat/x", "git push origin feat/x", "tmux kill-session -t x"]) {
    assert.equal(blockedToolCall("Bash", { command }, danger), null, command);
  }
});

test("git reset --hard is refused under every preset but free, through the hook Claude runs", () => {
  const toolInput = { command: "cd app && git -C . reset --hard" };
  const refusal = (preset) => {
    const settings = claudeGuardrailSettings(agentGuardrails({ agent: { permissionPreset: preset } }));
    if (!settings) return null;
    const config = settings.hooks.PreToolUse[0].hooks[0].command.split(" pre ")[1];
    return blockedToolCall("Bash", toolInput, decodeConfig(config));
  };
  assert.match(refusal("safe"), /git reset --hard is blocked/);
  assert.match(refusal("auto"), /git reset --hard is blocked/);
  assert.equal(refusal("free"), null);
});
