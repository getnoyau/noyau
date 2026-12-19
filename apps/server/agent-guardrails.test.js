// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentPreset, autoModeRules, claudeAutoModeSettings, finishRules, NOYAU_AUTO_MODE_ENVIRONMENT, PRESET_PERMISSION_MODE, projectPreset, projectSecretMode } from "../../packages/shared/agent-guardrails.js";
import { agentGuardrails, blockedToolCall, claudeGuardrailSettings, DANGER_DENY_RULES, decodeConfig, migrateAgentSecrets, repositoryStopHook, SECRET_DENY_RULES, STOP_CHECK_BUDGET_MS } from "./agent-guardrails.js";
import { accountSettingsArgs, defaultSettingsArgs } from "./claude-agent-settings.js";

const NOW = Date.parse("2026-12-17T10:00:00Z");

test("presets map to launch modes; projects saved before presets keep their behaviour", () => {
  assert.deepEqual(PRESET_PERMISSION_MODE, { safe: "supervised", auto: "full", free: "full" });
  assert.equal(projectPreset({}), "auto", "no default mode meant full access: existing yolo agents land on auto");
  assert.equal(agentGuardrails({ agent: {}, project: {} }).nativeAuto, false, "but keep their launch flags until a preset is saved");
  assert.equal(agentGuardrails({ agent: { permissionPreset: "auto" }, project: {} }).nativeAuto, true);
  assert.equal(agentGuardrails({ agent: {}, project: { permissionPreset: "free" } }).nativeAuto, false);
  assert.equal(projectPreset({ defaultPermissionMode: "full" }), "auto");
  assert.equal(projectPreset({ defaultPermissionMode: "supervised" }), "safe");
  assert.equal(projectPreset({ defaultPermissionMode: "accept-edits" }), "safe");
  assert.equal(projectPreset({ permissionPreset: "free", defaultPermissionMode: "supervised" }), "free");
  assert.equal(agentPreset({ permissionPreset: "safe" }, { permissionPreset: "free" }), "safe", "the agent's override wins");
  assert.equal(agentPreset({ permissionPreset: "bogus" }, { permissionPreset: "free" }), "free");
  assert.equal(agentPreset({}, null), "auto");
});

test("secret mode: new projects ask, migrated projects allow, no project has nothing to ask", () => {
  assert.equal(projectSecretMode({}), "ask");
  assert.equal(projectSecretMode({ agentSecrets: "allow" }), "allow");
  assert.equal(projectSecretMode({ agentSecrets: "nonsense" }), "ask");
  assert.equal(projectSecretMode(null), "allow");
});

test("migration opens existing projects once, never projects that already chose", () => {
  const projects = { a: { name: "A" }, b: { name: "B", agentSecrets: "ask" }, c: null };
  assert.deepEqual(migrateAgentSecrets(projects), [["a", { name: "A", agentSecrets: "allow" }]]);
  assert.deepEqual(migrateAgentSecrets(projects, { migrated: true }), [], "runs only once: later projects keep the ask default");
});

test("finish rules are cleaned and bounded", () => {
  assert.deepEqual(finishRules(null), { tests: false, build: false, version: false, commands: [] });
  const rules = finishRules({ tests: true, build: "yes", commands: ["npm run lint\nrm -rf /", "", ...Array.from({ length: 20 }, (_, index) => `echo ${index}`)] });
  assert.equal(rules.tests, true);
  assert.equal(rules.build, false, "only a real true enables a rule");
  assert.equal(rules.commands[0], "npm run lint rm -rf /", "one line per command");
  assert.equal(rules.commands.length, 10);
});

test("auto mode rules are cleaned, bounded, and added to Claude's own rules", () => {
  assert.deepEqual(autoModeRules(null), { environment: [], allow: [], softDeny: [], hardDeny: [] });
  const rules = autoModeRules({ environment: [" staging is a test server ", "", "two\nlines"], allow: "no", hardDeny: ["$defaults", "x".repeat(900)], other: ["y"] });
  assert.deepEqual(rules.environment, ["staging is a test server", "two lines"]);
  assert.deepEqual(rules.allow, []);
  assert.equal(rules.hardDeny.length, 1);
  assert.equal(rules.hardDeny[0].length, 500);
  assert.equal(autoModeRules({ allow: Array(99).fill("a") }).allow.length, 30);
  assert.deepEqual(claudeAutoModeSettings({}), { environment: ["$defaults", NOYAU_AUTO_MODE_ENVIRONMENT] }, "never without an environment line: Claude would offer its setup dialog");
  assert.deepEqual(claudeAutoModeSettings({ softDeny: ["send an email"], environment: ["e"] }), { environment: ["$defaults", NOYAU_AUTO_MODE_ENVIRONMENT, "e"], soft_deny: ["$defaults", "send an email"] });
});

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

test("Claude settings: deny rules and hooks follow the guardrails", () => {
  const settings = claudeGuardrailSettings({ secrets: true, danger: true, rules: finishRules({ tests: true }) }, { stateFile: "/tmp/state.json", serverDir: "/srv/noyau" });
  assert.deepEqual(settings.deny, [...SECRET_DENY_RULES, ...DANGER_DENY_RULES]);
  assert.ok(settings.deny.includes("Read(~/.ssh/**)") && settings.deny.includes("Read(**/.data/**)") && settings.deny.includes("Bash(cv-secret get:*)"));
  const pre = settings.hooks.PreToolUse[0].hooks[0].command;
  assert.match(pre, /^node '\/srv\/noyau\/guardrail-hook\.js' pre /);
  assert.deepEqual(decodeConfig(pre.split(" ").at(-1)), { secrets: true, danger: true });
  const stop = settings.hooks.Stop[0].hooks[0];
  assert.ok(stop.timeout < 600, "Claude cancels hooks after ten minutes");
  assert.ok(STOP_CHECK_BUDGET_MS < stop.timeout * 1000);
  assert.deepEqual(decodeConfig(stop.command.split(" ").at(-1)).rules.tests, true);

  const dangerOnly = claudeGuardrailSettings({ secrets: false, danger: true, rules: finishRules(null) }, { stateFile: "/tmp/s.json" });
  assert.deepEqual(dangerOnly.deny, DANGER_DENY_RULES);
  assert.equal(dangerOnly.hooks.Stop, undefined, "no rules, no Stop hook");
  assert.equal(claudeGuardrailSettings({ secrets: false, danger: false, rules: finishRules(null) }), null);
});

test("a test machine is enforced for every preset, and says where to run the suite", () => {
  const guardrails = agentGuardrails({ agent: { permissionPreset: "free" }, testMachine: "test-box" });
  const settings = claudeGuardrailSettings(guardrails, { serverDir: "/srv/noyau" });
  const config = decodeConfig(settings.hooks.PreToolUse[0].hooks[0].command.split(" ").at(-1));
  assert.deepEqual(config, { secrets: false, danger: false, testMachine: "test-box" });
  assert.match(blockedToolCall("Bash", { command: "npm test" }, config), /whole test suite.*test-box/);
  assert.equal(blockedToolCall("Bash", { command: "npm test" }, { danger: true }), null, "off by default");
  assert.equal(blockedToolCall("Read", { file_path: "npm test" }, config), null);
});

test("a repository with its own Stop hook gets no guardrail Stop hook; deny rules stay", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "guardrail-repo-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const worktree = path.join(dir, "apps", "web");
  await fs.mkdir(path.join(dir, ".git"), { recursive: true });
  await fs.mkdir(worktree, { recursive: true });
  assert.equal(repositoryStopHook(worktree), false, "no .claude settings");
  await fs.mkdir(path.join(dir, ".claude"));
  await fs.writeFile(path.join(dir, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "x" }] }], Stop: [] } }));
  assert.equal(repositoryStopHook(worktree), false, "an empty Stop list is no hook");
  await fs.writeFile(path.join(dir, ".claude", "settings.local.json"), "{ broken");
  assert.equal(repositoryStopHook(worktree), false, "a broken file is ignored");
  await fs.writeFile(path.join(dir, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "node scripts/hooks/stop-check.mjs" }] }] } }));
  assert.equal(repositoryStopHook(worktree), true, "found from a subfolder");
  assert.equal(repositoryStopHook(null), false);

  const guardrails = { secrets: true, danger: true, rules: finishRules({ tests: true }) };
  const settings = claudeGuardrailSettings(guardrails, { stateFile: "/tmp/s.json", hasOwnStopHook: true });
  assert.equal(settings.hooks.Stop, undefined);
  assert.ok(settings.hooks.PreToolUse && settings.deny.length);
  assert.ok(claudeGuardrailSettings(guardrails, { stateFile: "/tmp/s.json" }).hooks.Stop);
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

test("Claude --settings files carry the guardrails on both default and named accounts", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "guardrails-"));
  const home = process.env.HOME;
  process.env.HOME = dir;
  t.after(async () => { process.env.HOME = home; await fs.rm(dir, { recursive: true, force: true }); });
  const guardrails = claudeGuardrailSettings({ secrets: true, danger: true, rules: finishRules({ version: true }) }, { stateFile: path.join(dir, "state.json") });
  const own = path.join(dir, "agent.json");
  await fs.writeFile(own, JSON.stringify({ permissions: { deny: ["Read(./secret.txt)"], allow: ["Bash(ls:*)"] }, hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }));
  const options = { file: own, dirMode: 0o700, fileMode: 0o600, guardrails };

  const defaultArgs = await defaultSettingsArgs({ ...options, runtimeFile: path.join(dir, "default.json") });
  const written = JSON.parse(await fs.readFile(defaultArgs[1], "utf8"));
  assert.deepEqual(written.permissions.allow, ["Bash(ls:*)"]);
  assert.ok(written.permissions.deny.includes("Read(./secret.txt)") && written.permissions.deny.includes("Read(**/.env)"));
  assert.equal(written.hooks.Stop.length, 3, "the agent's own Stop hook, Noyau's notify hook and the rules check");
  assert.ok(written.hooks.PreToolUse[0].hooks[0].command.includes("guardrail-hook.js"));

  const accountArgs = await accountSettingsArgs({ ...options, runtimeFile: path.join(dir, "account.json") });
  const account = JSON.parse(await fs.readFile(accountArgs[1], "utf8"));
  assert.ok(account.permissions.deny.includes("Bash(tmux kill-server:*)"));
  assert.ok(account.hooks.Stop.some((group) => group.hooks[0].command.includes("guardrail-hook.js stop") || group.hooks[0].command.includes("guardrail-hook.js' stop")));

  await fs.writeFile(own, JSON.stringify({ disableAllHooks: true }));
  const noHooks = JSON.parse(await fs.readFile((await defaultSettingsArgs({ ...options, runtimeFile: path.join(dir, "nohooks.json") }))[1], "utf8"));
  assert.ok(noHooks.permissions.deny.includes("Read(~/.ssh/**)"), "deny rules hold even when hooks are off");
  assert.equal(noHooks.hooks, undefined);
});
