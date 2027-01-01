// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController } from "../apps/server/tmux.js";
import { TMUX_SEPARATOR, batchTmuxCommands, chainCommands, literalKeyCommands } from "../apps/server/tmux-commands.js";

// A launch is followed by two watches, 15 s for its crash and 42 s for its trust menu: nothing here reads them, and they would keep this file open.
class Controller extends TmuxController {
  launchWindowMs = 0;
  async acceptTrustPrompt() { return null; }
}

test("switching Claude, Codex and Antigravity preserves public ID, runtime ID, aliases and metadata", async () => {
  const id = "noyau-agent-mvqmy99s-7a5f";
  const entries = { [id]: { agentId: id, agentAliases: ["noyau-claude-mvnjtlij-8737"], assistant: "claude", core: true, createdAt: "2026-10-01", threadId: "obsolete", agentSessionId: "obsolete", transcriptPath: "obsolete", model: "old-model" } };
  const store = { get: (key) => entries[key], set: async (key, value) => { entries[key] = value; } };
  const controller = new Controller({ store, workspaceRoot: os.tmpdir() });
  const commands = [];
  controller.run = async (args) => { commands.push(args); return { stdout: "" }; };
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
  const controller = new Controller({ store: { get: () => entry, set: async () => { saved = true; } }, workspaceRoot: os.tmpdir() });
  controller.run = async () => { throw new Error("respawn failed"); };
  await assert.rejects(controller.create({ replaceId: id, assistant: "codex", cwd: os.tmpdir() }), /respawn failed/);
  assert.equal(saved, false);
  assert.equal(entry.assistant, "claude");
  await assert.rejects(controller.create({ replaceId: "invalid/id", assistant: "codex", cwd: os.tmpdir() }), /Session to replace not found/);
});

test("unrestricted mode uses agent-specific CLI flag", async () => {
  const saved = [];
  const controller = new Controller({ store: { set: async (_id, value) => saved.push(value) }, workspaceRoot: os.tmpdir() });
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

test("new agent rejects missing working directory", async () => {
  const controller = new Controller({ store: {}, workspaceRoot: os.tmpdir() });
  await assert.rejects(() => controller.create({ assistant: "codex", cwd: path.join(os.tmpdir(), "noyau-missing-directory") }), /Working folder not found/);
});

test("agent restart targets first pane and preserves exact context", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-codex-restart-"));
  await fs.writeFile(path.join(directory, "rollout-2026-09-07T10-00-00-thread-id.jsonl"), "{}\n");
  const controller = new Controller({ store: {}, workspaceRoot: os.tmpdir(), codexSessionsRoot: directory });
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
  const controller = new Controller({ store, workspaceRoot: os.tmpdir() });
  controller.run = async () => {
    const error = new Error("Command failed");
    error.stderr = "can't find session: noyau-codex-gone";
    throw error;
  };
  await controller.kill("noyau-codex-gone");
  assert.deepEqual(events, [["set", false], ["remove", "noyau-codex-gone"]]);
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
  const controller = new Controller({ store, workspaceRoot: os.tmpdir() });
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
  const controller = new Controller({ store, workspaceRoot: os.tmpdir() });
  controller.list = async () => [];
  controller.run = async () => ({ stdout: "" });
  const restoring = controller.restorePersisted({ spacingMs: 60 });
  // During the wait before the second relaunch: the second agent is closed, the third is being stopped.
  setTimeout(() => { delete data["noyau-claude-two"]; data["noyau-claude-three"].autoRestore = false; }, 20);
  const result = await restoring;
  assert.deepEqual(result, { restored: ["noyau-claude-one"], failed: [] });
  assert.equal(data["noyau-claude-two"], undefined);
});

test("restarting a Claude agent resumes its thread only while the transcript exists", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-thread-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const transcriptPath = path.join(directory, "thread-1.jsonl");
  await fs.writeFile(transcriptPath, "{}\n");
  const id = "noyau-claude-thread";
  const entry = { assistant: "claude", cwd: os.tmpdir(), agentSessionId: "thread-1", transcriptPath };
  const controller = new Controller({ store: { get: () => entry, set: async () => {} }, workspaceRoot: os.tmpdir() });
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

test("agent restart with resume=false starts fresh without resuming conversation", async () => {
  const controller = new Controller({ store: {}, workspaceRoot: os.tmpdir() });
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
  const controller = new Controller({ binary, store: { get: () => null, all: () => ({}) }, workspaceRoot: os.tmpdir() });
  const [session] = await controller.list();
  assert.equal(session.id, "s1");
  assert.equal(session.activityAt, new Date(1793541891 * 1000).toISOString());
  await fs.rm(directory, { recursive: true, force: true });
});
