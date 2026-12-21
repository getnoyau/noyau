// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController, classifyAssistant, createSessionId, validSessionId } from "../apps/server/tmux.js";
import { TMUX_SEPARATOR, batchTmuxCommands, chainCommands, literalKeyCommands } from "../apps/server/tmux-commands.js";
import { agentGuardrails } from "../apps/server/agent-guardrails.js";
import { NOYAU_AUTO_MODE_ENVIRONMENT } from "../packages/shared/agent-guardrails.js";

test("session identifiers stay tmux-safe", () => {
  const id = createSessionId("codex");
  assert.match(id, /^noyau-agent-[a-z0-9]+-[a-f0-9]{4}$/);
  assert.equal(validSessionId(id), true);
  assert.equal(validSessionId("bad/name"), false);
});

test("assistant classification uses metadata first", () => {
  assert.equal(classifyAssistant("node", "claude"), "claude");
  assert.equal(classifyAssistant("codex", null), "codex");
  assert.equal(classifyAssistant("zsh", null), "shell");
});

test("switching Claude, Codex and Antigravity preserves public ID, runtime ID, aliases and metadata", async () => {
  const id = "noyau-agent-mvqmy99s-7a5f";
  const entries = { [id]: { agentId: id, agentAliases: ["noyau-claude-mvnjtlij-8737"], assistant: "claude", core: true, createdAt: "2026-10-01", threadId: "obsolete", agentSessionId: "obsolete", transcriptPath: "obsolete", model: "old-model" } };
  const store = { get: (key) => entries[key], set: async (key, value) => { entries[key] = value; } };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  controller.acceptTrustPrompt = async () => {};
  for (const assistant of ["codex", "antigravity", "claude"]) {
    const result = await controller.create({ replaceId: id, name: "Manager", assistant, cwd: os.tmpdir(), prompt: "handover", yolo: true });
    assert.equal(result.id, id);
    assert.equal(result.agentId, id);
    assert.equal(result.assistant, assistant);
    assert.equal(result.core, true);
    assert.equal(result.createdAt, "2026-10-01");
    assert.deepEqual(result.agentAliases, ["noyau-claude-mvnjtlij-8737"]);
    assert.equal(result.threadId, null);
    assert.equal(result.agentSessionId, null);
    assert.equal(result.transcriptPath, null);
    assert.equal(result.model, null);
    assert.equal(result.migratedTo, null);
  }
  const replacements = commands.filter((args) => args[0] === "respawn-pane");
  assert.equal(replacements.length, 3);
  for (const args of replacements) {
    assert.equal(args[3], `=${id}:0.0`);
    assert.ok(args.includes(`NOYAU_SESSION_ID=${id}`));
    assert.ok(args.includes("handover"));
  }
  assert.equal(commands.some((args) => ["new-session", "kill-session"].includes(args[0])), false);
});

test("failed replacement leaves previous identity and metadata intact", async () => {
  const id = "noyau-claude-mvnjtlij-8737";
  const entry = { assistant: "claude", agentId: "noyau-agent-mvnjtlij-8737" };
  let saved = false;
  const controller = new TmuxController({ store: { get: () => entry, set: async () => { saved = true; } }, workspaceRoot: os.tmpdir() });
  controller.run = async () => { throw new Error("respawn failed"); };
  await assert.rejects(controller.create({ replaceId: id, assistant: "codex", cwd: os.tmpdir() }), /respawn failed/);
  assert.equal(saved, false);
  assert.equal(entry.assistant, "claude");
  await assert.rejects(controller.create({ replaceId: "invalid/id", assistant: "codex", cwd: os.tmpdir() }), /Session to replace not found/);
});

test("missing tmux socket is an empty session list", async () => {
  const controller = new TmuxController({ store: {}, workspaceRoot: os.tmpdir() });
  controller.run = async () => {
    const error = new Error("Command failed");
    error.stderr = "error connecting to /tmp/tmux-1000/default (No such file or directory)";
    throw error;
  };
  assert.deepEqual(await controller.list(), []);
});

test("unrestricted mode uses agent-specific CLI flag", async () => {
  const saved = [];
  const controller = new TmuxController({ store: { set: async (_id, value) => saved.push(value) }, workspaceRoot: os.tmpdir() });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  const lastCreation = () => commands.filter((args) => args.includes("new-session")).at(-1);
  await controller.create({ assistant: "codex", cwd: os.tmpdir(), yolo: true });
  const codexCommand = lastCreation();
  assert.deepEqual(codexCommand.slice(codexCommand.indexOf("codex")), ["codex", "--no-alt-screen", "--yolo", "-c", "check_for_update_on_startup=false", "-c", "analytics.enabled=false", "--dangerously-bypass-hook-trust"]);
  assert.equal(saved[0].runningYolo, true);
  assert.equal(saved[0].autoRestore, true);

  await controller.create({ assistant: "claude", cwd: os.tmpdir(), yolo: true });
  const claudeCommand = lastCreation();
  assert.deepEqual(claudeCommand.slice(claudeCommand.indexOf("claude")), ["claude", "--chrome", "--dangerously-skip-permissions"]);
});

test("a full-access Claude agent runs in native auto mode unless its preset is free", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-auto-mode-"));
  const data = {};
  const store = { all: () => data, get: (id) => data[id], set: async (id, value) => { data[id] = value; } };
  const permissionFlags = async ({ preset, hasAutoMode = true, permissionMode = "full", assistant = "claude" }) => {
    const controller = new TmuxController({
      store, workspaceRoot: os.tmpdir(), agentSettingsRoot: directory, claudeAutoMode: async () => hasAutoMode,
      guardrailsFor: async (agent) => agentGuardrails({ agent, project: { permissionPreset: preset, agentSecrets: "allow", autoMode: { allow: ["restart staging"] } } }),
    });
    const commands = [];
    controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
    controller.exists = async () => true;
    controller.list = async () => [];
    const last = () => {
      const args = commands.filter((command) => command.includes(assistant)).at(-1);
      const index = args.findIndex((arg) => arg === "--permission-mode" || arg === "--dangerously-skip-permissions");
      return args.slice(index, args[index] === "--permission-mode" ? index + 2 : index + 1).join(" ");
    };
    const { id } = await controller.create({ assistant, cwd: os.tmpdir(), permissionMode });
    const created = last();
    await controller.restartAgent({ id, assistant, cwd: os.tmpdir(), threadId: null, yolo: permissionMode === "full" });
    const restarted = last();
    const entry = { ...data[id], autoRestore: true };
    for (const key of Object.keys(data)) delete data[key];
    data[id] = entry;
    const { failed } = await controller.restorePersisted({ spacingMs: 0 });
    assert.deepEqual(failed, []);
    const restored = last();
    if (assistant === "claude") {
      const settings = await fs.readFile(path.join(directory, `${id}.default-runtime.json`), "utf8").then(JSON.parse, () => ({}));
      assert.equal(Boolean(settings.hooks?.PermissionDenied), created === "--permission-mode auto", "refusals are reported in auto mode only");
      assert.deepEqual(settings.autoMode, created === "--permission-mode auto" ? { environment: ["$defaults", NOYAU_AUTO_MODE_ENVIRONMENT], allow: ["$defaults", "restart staging"] } : undefined);
    }
    assert.deepEqual([restarted, restored], [created, created]);
    return created;
  };
  assert.equal(await permissionFlags({ preset: "auto" }), "--permission-mode auto");
  assert.equal(await permissionFlags({ preset: "safe" }), "--permission-mode auto");
  assert.equal(await permissionFlags({ preset: "free" }), "--dangerously-skip-permissions");
  assert.equal(await permissionFlags({ preset: undefined }), "--dangerously-skip-permissions", "projects from before presets keep their flags");
  assert.equal(await permissionFlags({ preset: "auto", hasAutoMode: false }), "--dangerously-skip-permissions");
  assert.equal(await permissionFlags({ preset: "safe", permissionMode: "supervised" }), "--permission-mode manual");
  assert.equal(await permissionFlags({ preset: "auto", assistant: "antigravity" }), "--dangerously-skip-permissions");
  await fs.rm(directory, { recursive: true, force: true });
});

test("agent creation defaults projectLogo to true when projectId is set", async () => {
  const saved = [];
  const controller = new TmuxController({ store: { set: async (_id, value) => saved.push(value) }, workspaceRoot: os.tmpdir() });
  controller.run = async () => ({ stdout: "" });
  await controller.create({ assistant: "codex", cwd: os.tmpdir(), projectId: "project-1" });
  assert.equal(saved[0].projectLogo, true);
  await controller.create({ assistant: "codex", cwd: os.tmpdir() });
  assert.equal(saved[1].projectLogo, false);
});

test("new agent rejects missing working directory", async () => {
  const controller = new TmuxController({ store: {}, workspaceRoot: os.tmpdir() });
  await assert.rejects(() => controller.create({ assistant: "codex", cwd: path.join(os.tmpdir(), "noyau-missing-directory") }), /Working folder not found/);
});

test("agent restart targets first pane and preserves exact context", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-codex-restart-"));
  await fs.writeFile(path.join(directory, "rollout-2026-09-07T10-00-00-thread-id.jsonl"), "{}\n");
  const controller = new TmuxController({ store: {}, workspaceRoot: os.tmpdir(), codexSessionsRoot: directory });
  let command = null;
  let cleared = null;
  controller.run = async (args) => { if (args[0] === "clear-history") cleared = args; else if (args[0] !== "set-environment") command = args; return { stdout: "" }; };
  await controller.restartAgent({ id: "noyau-codex-safe", assistant: "codex", cwd: os.tmpdir(), threadId: "thread-id", yolo: true });
  // The old conversation must not stay in the relaunched pane's scrollback.
  assert.deepEqual(cleared, ["clear-history", "-H", "-t", "=noyau-codex-safe:0.0"]);
  assert.deepEqual(command, ["respawn-pane", "-k", "-t", "=noyau-codex-safe:0.0", "-c", os.tmpdir(), "-e", "NOYAU_SESSION_ID=noyau-codex-safe", "codex", "--no-alt-screen", "--yolo", "-c", "check_for_update_on_startup=false", "-c", "analytics.enabled=false", "--dangerously-bypass-hook-trust", "resume", "thread-id"]);

  // Thread not found on disk: fall back to the last conversation rather than let codex exit with an error.
  await controller.restartAgent({ id: "noyau-codex-safe", assistant: "codex", cwd: os.tmpdir(), threadId: "thread-gone", yolo: true });
  assert.equal(command.at(-1), "--last");

  await fs.rm(directory, { recursive: true, force: true });
});

test("agent stop removes metadata when tmux session already ended", async () => {
  const events = [];
  const entry = { assistant: "codex", autoRestore: true };
  const store = {
    get: () => entry,
    set: async (_id, value) => events.push(["set", value.autoRestore]),
    remove: async (id) => events.push(["remove", id]),
  };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  controller.run = async () => {
    const error = new Error("Command failed");
    error.stderr = "can't find session: noyau-codex-gone";
    throw error;
  };
  await controller.kill("noyau-codex-gone");
  assert.deepEqual(events, [["set", false], ["remove", "noyau-codex-gone"]]);
});

test("legacy restore plan keeps only live sessions", async () => {
  const data = {
    "noyau-codex-live": { assistant: "codex" },
    "noyau-codex-stale": { assistant: "codex" },
  };
  const store = {
    all: () => data,
    setMany: async (entries) => entries.forEach(([id, value]) => { data[id] = value; }),
  };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  controller.list = async () => [{ id: "noyau-codex-live" }];
  const result = await controller.initializeRestorePlan();
  assert.deepEqual(result, { live: 1, migrated: 2 });
  assert.equal(data["noyau-codex-live"].autoRestore, true);
  assert.equal(data["noyau-codex-stale"].autoRestore, false);
});

test("boot restore resumes exact agent contexts", async () => {
  const data = {
    "noyau-codex-safe": { assistant: "codex", cwd: os.tmpdir(), yolo: true, threadId: "codex-thread", autoRestore: true },
    "noyau-claude-safe": { assistant: "claude", cwd: os.tmpdir(), yolo: true, agentSessionId: "claude-session", autoRestore: true },
    "noyau-shell-safe": { assistant: "shell", cwd: os.tmpdir(), autoRestore: true },
  };
  const store = {
    all: () => data,
    set: async (id, value) => { data[id] = value; },
  };
  const commands = [];
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  controller.list = async () => [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  const result = await controller.restorePersisted({ spacingMs: 0 });
  assert.deepEqual(result.failed, []);
  assert.equal(result.restored.length, 3);
  assert.deepEqual(commands[0], ["new-session", "-d", "-s", "noyau-codex-safe", "-c", os.tmpdir(), "-e", "NOYAU_SESSION_ID=noyau-codex-safe", "codex", "--no-alt-screen", "--yolo", "-c", "check_for_update_on_startup=false", "-c", "analytics.enabled=false", "--dangerously-bypass-hook-trust", "resume", "codex-thread"]);
  assert.deepEqual(commands[1], ["new-session", "-d", "-s", "noyau-claude-safe", "-c", os.tmpdir(), "-e", "NOYAU_SESSION_ID=noyau-claude-safe", "claude", "--chrome", "--dangerously-skip-permissions", "--resume", "claude-session"]);
  assert.deepEqual(commands[2], ["new-session", "-d", "-s", "noyau-shell-safe", "-c", os.tmpdir(), "-e", "NOYAU_SESSION_ID=noyau-shell-safe"]);
});

test("an agent closed while the others are being restored is not relaunched", async () => {
  const agent = { assistant: "claude", cwd: os.tmpdir(), autoRestore: true };
  const data = { "noyau-claude-one": { ...agent }, "noyau-claude-two": { ...agent }, "noyau-claude-three": { ...agent } };
  const store = { all: () => data, get: (id) => data[id] || null, set: async (id, value) => { data[id] = value; } };
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  controller.list = async () => [];
  controller.run = async () => ({ stdout: "" });
  const restoring = controller.restorePersisted({ spacingMs: 60 });
  // During the wait before the second relaunch: the second agent is closed, the third is being stopped.
  setTimeout(() => { delete data["noyau-claude-two"]; data["noyau-claude-three"].autoRestore = false; }, 20);
  const result = await restoring;
  assert.deepEqual(result, { restored: ["noyau-claude-one"], failed: [] });
  assert.equal(data["noyau-claude-two"], undefined);
});

test("boot restore brings long-idle agents back asleep instead of launching their CLI", async () => {
  const data = {
    "noyau-claude-idle": { assistant: "claude", cwd: os.tmpdir(), agentSessionId: "idle", autoRestore: true, agentState: "available", agentStateUpdatedAt: "2026-01-01T00:00:00.000Z" },
    "noyau-claude-busy": { assistant: "claude", cwd: os.tmpdir(), agentSessionId: "busy", autoRestore: true, agentState: "working" },
  };
  const store = { all: () => data, get: (id) => data[id], set: async (id, value) => { data[id] = value; } };
  const commands = [];
  const controller = new TmuxController({ store, workspaceRoot: os.tmpdir() });
  controller.list = async () => [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  const result = await controller.restorePersisted({ spacingMs: 0, asleep: (id, entry) => entry.agentState === "available" });
  assert.equal(result.restored.length, 2);
  const sessions = commands.filter((args) => args[0] === "new-session");
  assert.ok(sessions[0].includes("sh") && !sessions[0].includes("claude"));
  assert.ok(sessions[1].includes("claude") && sessions[1].includes("busy"));
  assert.ok(data["noyau-claude-idle"].hibernatedAt);
  assert.equal(data["noyau-claude-busy"].hibernatedAt, undefined);
});

test("the tmux server leaves Noyau's cgroup: started in its own scope, or adopted live", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-scope-"));
  const proc = path.join(directory, "proc");
  await fs.mkdir(path.join(proc, "self"), { recursive: true });
  await fs.mkdir(path.join(proc, "4242"), { recursive: true });
  await fs.writeFile(path.join(proc, "self", "cgroup"), "0::/app.slice/noyau.service\n");
  await fs.writeFile(path.join(proc, "4242", "cgroup"), "0::/app.slice/noyau.service\n");
  const fakeTmux = path.join(directory, "tmux");
  const log = path.join(directory, "log");
  await fs.writeFile(fakeTmux, `#!/bin/sh\nif [ -f "${directory}/up" ]; then echo 4242; exit 0; fi\necho "no server running on /tmp/tmux-1000/default" >&2\nexit 1\n`, { mode: 0o755 });
  for (const tool of ["systemd-run", "busctl"]) await fs.writeFile(path.join(directory, tool), `#!/bin/sh\necho "${tool} $@" >> "${log}"\ntouch "${directory}/up"\n`, { mode: 0o755 });
  const scope = { unit: "noyau-agents", systemdRun: path.join(directory, "systemd-run"), busctl: path.join(directory, "busctl"), proc };
  const controller = new TmuxController({ binary: fakeTmux, store: {}, workspaceRoot: os.tmpdir(), serverScope: scope });
  // No server: start in a scope.
  assert.equal(await controller.ensureServer(), "started");
  // Server in Noyau's cgroup: adopted without restart.
  assert.equal(await controller.ensureServer(), "adopted");
  // Already elsewhere: nothing to do.
  await fs.writeFile(path.join(proc, "4242", "cgroup"), "0::/app.slice/noyau-agents-x.scope\n");
  assert.equal(await controller.ensureServer(), false);
  const calls = (await fs.readFile(log, "utf8")).trim().split("\n");
  assert.equal(calls.length, 2);
  assert.match(calls[0], /^systemd-run --user --scope --collect --quiet --unit=noyau-agents-\S+ .*tmux -u start-server ; set-option -g exit-empty off$/);
  assert.match(calls[1], /^busctl --user call .* StartTransientUnit ssa\(sv\)a\(sa\(sv\)\) noyau-agents-\S+\.scope fail 2 PIDs au 1 4242 CollectMode s inactive-or-failed 0$/);
  assert.equal(await new TmuxController({ binary: fakeTmux, store: {}, workspaceRoot: os.tmpdir() }).ensureServer(), false);
  await fs.rm(directory, { recursive: true, force: true });
});

test("restarting a Claude agent resumes its thread only while the transcript exists", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-thread-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const transcriptPath = path.join(directory, "thread-1.jsonl");
  await fs.writeFile(transcriptPath, "{}\n");
  const id = "noyau-claude-thread";
  const entry = { assistant: "claude", cwd: os.tmpdir(), agentSessionId: "thread-1", transcriptPath };
  const controller = new TmuxController({ store: { get: () => entry, set: async () => {} }, workspaceRoot: os.tmpdir() });
  let command;
  controller.run = async (args) => { if (args[0] === "respawn-pane") command = args; return { stdout: "" }; };
  const restart = (threadId) => controller.restartAgent({ id, assistant: "claude", cwd: os.tmpdir(), threadId, yolo: false });
  await restart("thread-1");
  assert.equal(command[command.indexOf("--resume") + 1], "thread-1");
  await fs.rm(transcriptPath);
  await restart("thread-1");
  assert.ok(command.includes("claude") && !command.includes("--resume"));
  // Another thread than the stored one: its file is unknown, Claude decides.
  await restart("thread-2");
  assert.equal(command[command.indexOf("--resume") + 1], "thread-2");
});

test("a codex thread with no session file on disk never reaches the resume flag", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-codex-sessions-"));
  await fs.writeFile(path.join(directory, "rollout-2026-09-07T10-00-00-11111111-2222-3333-4444-555555555555.jsonl"), "{}\n");
  const commands = [];
  const controller = new TmuxController({
    store: { set: async () => {} },
    workspaceRoot: os.tmpdir(),
    codexSessionsRoot: directory,
  });
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
  const lastCreation = () => commands.filter((args) => args.includes("new-session")).at(-1);

  // A known thread is resumed as is.
  await controller.create({ assistant: "codex", cwd: os.tmpdir(), threadId: "11111111-2222-3333-4444-555555555555" });
  assert.ok(lastCreation().includes("resume"));

  // A ghost thread would make codex exit with an error: start a fresh session.
  await controller.create({ assistant: "codex", cwd: os.tmpdir(), threadId: "99999999-9999-9999-9999-999999999999" });
  assert.ok(!lastCreation().includes("resume"));

  await fs.rm(directory, { recursive: true, force: true });
});

test("agent restart with resume=false starts fresh without resuming conversation", async () => {
  const controller = new TmuxController({ store: {}, workspaceRoot: os.tmpdir() });
  let command = null;
  controller.run = async (args) => { command = args; return { stdout: "" }; };

  await controller.restartAgent({ id: "noyau-codex-fresh", assistant: "codex", cwd: os.tmpdir(), yolo: true, resume: false });
  assert.ok(!command.includes("resume"));
  assert.ok(!command.includes("--last"));

  await controller.restartAgent({ id: "noyau-claude-fresh", assistant: "claude", cwd: os.tmpdir(), yolo: false, resume: false });
  assert.ok(!command.includes("--continue"));
  assert.ok(!command.includes("--resume"));

  await controller.restartAgent({ id: "noyau-antigravity-fresh", assistant: "antigravity", cwd: os.tmpdir(), yolo: false, resume: false });
  assert.ok(!command.includes("--continue"));
  assert.ok(!command.includes("--conversation"));
});

test("clearHistory executes tmux clear-history", async () => {
  const commands = [];
  const controller = new TmuxController({ store: {}, workspaceRoot: os.tmpdir() });
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };

  await controller.clearHistory("noyau-codex-test");
  assert.deepEqual(commands[0], ["clear-history", "-H", "-t", "=noyau-codex-test:0.0"]);
});

test("literal input keeps a trailing semicolon that tmux would take for a separator", () => {
  assert.deepEqual(literalKeyCommands("s", "ls -la"), [["send-keys", "-t", "s", "-l", "--", "ls -la"]]);
  assert.deepEqual(literalKeyCommands("s", "a;;"), [["send-keys", "-t", "s", "-l", "--", "a"], ["send-keys", "-t", "s", "-H", "3b", "3b"]]);
  assert.deepEqual(literalKeyCommands("s", ";"), [["send-keys", "-t", "s", "-H", "3b"]]);
  assert.deepEqual(literalKeyCommands("s", ""), []);
  assert.deepEqual(chainCommands([["a"], ["b", "c"]]), ["a", TMUX_SEPARATOR, "b", "c"]);
});


test("long unicode prompts are split into bounded tmux batches without losing text", () => {
 const text = `${"é🍜abc".repeat(4000)};`; const commands = literalKeyCommands("test", text); const batches = batchTmuxCommands(commands);
 assert.ok(batches.length > 1); assert.ok(batches.every(batch => batch.reduce((n, part) => n + Buffer.byteLength(String(part)) + 1, 0) <= 6000));
 const rebuilt = commands.map(command => command.includes("-H") ? ";".repeat(command.filter(x => x === "3b").length) : command.at(-1)).join(""); assert.equal(rebuilt,text);
});

test("tmux output stays tab-separated without a UTF-8 locale", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tmux-args-"));
  const binary = path.join(directory, "tmux");
  // tmux replaces -F tabs by "_" unless -u forces UTF-8: the fake mirrors that behaviour.
  await fs.writeFile(binary, `#!/bin/sh\nif [ "$1" = "-u" ]; then printf 's1\\t1793541891\\t1\\tzsh\\t/tmp\\t42\\n'; else printf 's1_1793541891_1_zsh_/tmp_42\\n'; fi\n`, { mode: 0o755 });
  const controller = new TmuxController({ binary, store: { get: () => null, all: () => ({}) }, workspaceRoot: os.tmpdir() });
  const [session] = await controller.list();
  assert.equal(session.id, "s1");
  assert.equal(session.activityAt, new Date(1793541891 * 1000).toISOString());
  await fs.rm(directory, { recursive: true, force: true });
});

test("prepareTmuxSocketDir: falls back to the temp folder if tmux cannot create /run/tmux, otherwise touches nothing", async () => {
  const { prepareTmuxSocketDir } = await import("../apps/server/tmux.js");
  const failing = async () => { throw Object.assign(new Error("exit 1"), { stderr: "couldn't create directory /run/tmux/0 (No such file or directory)\n" }); };
  const env = {};
  const logs = [];
  assert.equal(await prepareTmuxSocketDir("tmux", { env, exec: failing, log: (line) => logs.push(line), tmpdir: "/tmp" }), "/tmp");
  assert.equal(env.TMUX_TMPDIR, "/tmp");
  assert.match(logs[0], /\/run\/tmux\/0 unavailable/);
  const noServer = async () => { throw Object.assign(new Error("exit 1"), { stderr: "no server running on /tmp/tmux-1000/default\n" }); };
  const untouched = {};
  assert.equal(await prepareTmuxSocketDir("tmux", { env: untouched, exec: noServer, log: () => {} }), null);
  assert.equal(untouched.TMUX_TMPDIR, undefined);
  const preset = { TMUX_TMPDIR: "/srv/tmux" };
  assert.equal(await prepareTmuxSocketDir("tmux", { env: preset, exec: failing, log: () => {} }), null);
  assert.equal(preset.TMUX_TMPDIR, "/srv/tmux");
});

test("first launch: the chained welcome screens are all accepted", async () => {
  const { TmuxController } = await import("../apps/server/tmux.js");
  const screens = ["Choose the text style that looks best with your terminal\n ❯ ✔ Auto (match terminal)\n   Dark mode\n   Light mode\n", " Security notes:\n 1. Claude can make mistakes.\n Press Enter to continue", "Quick safety check: Is this a project you created or one you trust?\n ❯ No, exit\n   Yes, I trust this folder\n Enter to confirm · Esc to cancel", "❯ \n"];
  const controller = Object.create(TmuxController.prototype);
  let screen = 0; const sent = [];
  controller.captureVisible = async () => screens[screen];
  controller.run = async (args) => { sent.push(args.at(-1)); if (args.at(-1) === "C-m") screen += 1; };
  assert.equal(await controller.acceptTrustPrompt("noyau-agent-x", { attempts: 20, delay: 1 }), "Yes, I trust this folder");
  assert.deepEqual(sent, ["C-m", "C-m", "Down", "C-m"]);
});

test("a pane that printed nothing since its last capture is not captured again", async () => {
  const id = "noyau-agent-mvqmy99s-7a5f";
  const controller = new TmuxController({ store: { get: () => ({}), set: async () => {} }, workspaceRoot: os.tmpdir() });
  const realNow = Date.now;
  let clock = 1_800_000_000_000;
  Date.now = () => clock;
  let outputAt = Math.floor(clock / 1000) - 10;
  let captures = 0;
  controller.run = async (args) => {
    if (args[0] === "list-sessions") return { stdout: `${id}\t1\t1\tclaude\t/tmp\t42\t${outputAt}\n` };
    if (args[0] === "capture-pane") { captures += 1; return { stdout: `screen ${captures}` }; }
    return { stdout: "" };
  };
  try {
    const read = async () => { await controller.list(); return controller.capture(id); };
    assert.equal(await read(), "screen 1");
    clock += 5_000;
    assert.equal(await read(), "screen 1", "no new output: reuse");
    outputAt = Math.floor(clock / 1000); clock += 5_000;
    assert.equal(await read(), "screen 2", "new output: capture again");
    clock += 5_000;
    await controller.run(["send-keys", "-t", id, "x"]).then(() => controller.invalidateReads(["send-keys", "-t", id, "x"]));
    assert.equal(await read(), "screen 3", "input to the pane clears the copy");
    clock += 31_000;
    assert.equal(await read(), "screen 4", "never older than 30 s");
  } finally { Date.now = realNow; }
});

test("only started panes are placed in the agents' memory slice", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tmux-slice-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const log = path.join(directory, "log");
  const fakeTmux = path.join(directory, "tmux");
  await fs.writeFile(fakeTmux, `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in *pane_pid*) echo 4242;; esac\n`, { mode: 0o755 });
  const placed = [];
  const agentSlice = { limitMb: 8192, place: async (pid) => { placed.push(pid); return true; } };
  const controller = new TmuxController({ binary: fakeTmux, store: {}, workspaceRoot: os.tmpdir(), agentSlice });
  await controller.run(["send-keys", "-t", "=a:0.0", "x"]);
  assert.deepEqual(placed, []);
  await controller.run(["new-session", "-d", "-s", "a", "sh"]);
  await controller.run(["respawn-pane", "-k", "-t", "=a:0.0", "sh"]);
  assert.deepEqual(placed, [4242, 4242]);
  const targets = (await fs.readFile(log, "utf8")).split("\n").filter((line) => line.includes("pane_pid"));
  assert.deepEqual(targets, ["-u display-message -p -t =a: #{pane_pid}", "-u display-message -p -t =a:0.0 #{pane_pid}"]);
  agentSlice.limitMb = null;
  await controller.run(["new-session", "-d", "-s", "b", "sh"]);
  assert.equal(placed.length, 2, "no limit set");
});
