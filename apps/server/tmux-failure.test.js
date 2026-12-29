// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController, tmuxFailure } from "./tmux.js";

test("a tmux error does not copy the command, the token or the instruction", () => {
  const raw = Object.assign(new Error("Command failed: tmux -u new-session -d -s a -e NOYAU_AGENT_TOKEN=nya_secret claude --mémoire Consigne privée\nerror connecting to /tmp/x (File name too long)\n"), { code: 1, stderr: "error connecting to /tmp/x (File name too long)\n" });
  const failure = tmuxFailure("new-session", raw);
  assert.equal(failure.message, "tmux new-session failed: error connecting to /tmp/x (File name too long)");
  assert.doesNotMatch(failure.message, /nya_secret|Consigne/);
  assert.equal(failure.stderr, raw.stderr);
  assert.equal(failure.code, 1);
});

test("an agent whose owner lost its folder or project does not restart there", async () => {
  const entry = { profileId: "sam", assistant: "codex", cwd: "/projects/atlas", projectId: "atlas" };
  const checked = [];
  const tmux = new TmuxController({ store: { get: (id) => (id === "noyau-codex-1" ? entry : null), set: async () => {} }, workspaceRoot: "/tmp", launchAllowed: (profileId, target) => { checked.push([profileId, target]); return false; } });
  tmux.run = async () => { throw new Error("must not spawn"); };
  await assert.rejects(tmux.restartAgent({ id: "noyau-codex-1", assistant: "codex", cwd: entry.cwd }), (error) => error.statusCode === 403);
  await assert.rejects(tmux.restoreOne("noyau-codex-1", entry), (error) => error.statusCode === 403);
  assert.deepEqual(checked, [["sam", { cwd: "/projects/atlas", projectId: "atlas" }], ["sam", { cwd: "/projects/atlas", projectId: "atlas" }]]);
});

test("literal keys starting with a dash are never read as tmux options", async () => {
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp" });
  const runs = [];
  tmux.run = async (args) => { runs.push(args); return { stdout: "" }; };
  await tmux.sendKeys("noyau-claude-a", [{ literal: "-Rt=noyau-claude-victim" }]);
  assert.deepEqual(runs, [["send-keys", "-t", "noyau-claude-a", "-l", "--", "-Rt=noyau-claude-victim"]]);
});

test("without stderr, the raw command message is dropped", () => {
  assert.equal(tmuxFailure("send-keys", new Error("Command failed: tmux -u send-keys -t x secret")).message, "tmux send-keys failed");
});

test("the agent receives the address and data folder of its server, not the assumed port 4242", async () => {
  const { TmuxController } = await import("./tmux.js");
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp", agentToken: (id) => `jeton-${id}`, agentEnv: { NOYAU_API_URL: "https://127.0.0.1:5310", NOYAU_DATA_DIR: "/home/lea/.noyau/data", VIDE: "" } });
  assert.deepEqual(tmux.sessionEnv("a1"), ["-e", "NOYAU_SESSION_ID=a1", "-e", "NOYAU_API_URL=https://127.0.0.1:5310", "-e", "NOYAU_DATA_DIR=/home/lea/.noyau/data", "-e", "NOYAU_AGENT_TOKEN=jeton-a1"]);
});

test("launch instruction after the memory: the agent handles it instead of waiting", async () => {
  const { launchPrompt } = await import("./tmux.js");
  const memory = "MÉMOIRE\n<noyau_memory_data>x</noyau_memory_data>\nReview this memory and wait for the next request. Do not execute earlier tasks.";
  assert.equal(launchPrompt(memory, "Lis src/prix.js"), "MÉMOIRE\n<noyau_memory_data>x</noyau_memory_data>\nReview this memory, then handle the request below.\n\nLis src/prix.js");
  assert.equal(launchPrompt(memory, ""), memory);
  assert.equal(launchPrompt("", "Go"), "Go");
});

test("default Claude account: the agent's profile is passed on, so a member does not inherit an instance account", async () => {
  const seen = [];
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp" });
  tmux.defaultClaudeAccount = async (entry) => { seen.push(entry.profileId); return entry.profileId === "membre" ? null : "claude-admin"; };
  tmux.moveClaudeAccount = async (id, entry, accountId) => ({ ...entry, claudeAccountId: accountId });
  assert.equal((await tmux.bindClaudeAccount(null, { assistant: "claude", cwd: "/tmp", profileId: "membre" })).claudeAccountId, undefined);
  assert.equal((await tmux.bindClaudeAccount(null, { assistant: "claude", cwd: "/tmp", profileId: "admin" })).claudeAccountId, "claude-admin");
  assert.deepEqual(seen, ["membre", "admin"]);
});

test("a restarted agent receives the token signed with the current key, not the stale session one", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-restart-token-"));
  try {
    const entry = { assistant: "shell", cwd: dir };
    const tmux = new TmuxController({ store: { get: () => entry, set: async () => {} }, workspaceRoot: dir, agentToken: (id) => `nya_${id}.fresh` });
    const spawned = [];
    tmux.spawn = async (args) => { spawned.push(args); };
    tmux.run = async () => "";
    tmux.clearHistory = async () => {};
    await tmux.restartAgent({ id: "noyau-agent-1", assistant: "shell", cwd: dir });
    assert.ok(spawned[0].includes("NOYAU_AGENT_TOKEN=nya_noyau-agent-1.fresh"));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a sandboxed member's thread follows an account switch into its private copy, and a lost thread does not kill the restore", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-member-thread-"));
  try {
    const host = (account) => path.join(dir, "accounts", account);
    const overlay = (profileId, accountDir) => path.join(dir, "overlays", profileId, path.basename(accountDir));
    const relative = path.join("projects", "-scratch-anna", "t1.jsonl");
    const written = path.join(overlay("anna", host("old")), relative);
    await fs.mkdir(path.dirname(written), { recursive: true });
    await fs.writeFile(written, "{}\n");
    const sessions = { "noyau-agent-a": { profileId: "anna", assistant: "claude", cwd: dir, claudeAccountId: "new", agentSessionId: "t1", transcriptPath: written } };
    const store = { get: (id) => sessions[id], set: async (id, value) => { sessions[id] = value; } };
    const tmux = new TmuxController({ store, workspaceRoot: dir, claudeConfigForAccount: host, sandbox: { applies: (profileId) => profileId === "anna" } });
    tmux.memberAccountDir = overlay;
    const moved = await tmux.bindClaudeAccount("noyau-agent-a", sessions["noyau-agent-a"]);
    assert.equal(moved.transcriptPath, path.join(overlay("anna", host("new")), relative));
    assert.equal(await fs.readFile(moved.transcriptPath, "utf8"), "{}\n");
    await assert.rejects(fs.stat(path.join(host("new"), relative)), "never written in the owner's own account folder");

    const launched = [];
    tmux.spawn = async (args) => { launched.push(args); };
    tmux.memoryLaunch = async () => ({ args: [] });
    tmux.agentSettingsArgs = async () => [];
    tmux.launchEnvironment = async () => [];
    tmux.postLaunch = async () => {};
    await fs.rm(moved.transcriptPath);
    await tmux.restoreOne("noyau-agent-a", sessions["noyau-agent-a"]).catch(() => {});
    assert.ok(launched.length, "the agent is launched");
    assert.ok(!launched.flat().includes("--resume"), "no resume of a thread Claude cannot find");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("an agent moved to another Claude account restarts on its conversation", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-moved-thread-"));
  try {
    const root = (account) => path.join(dir, "accounts", account);
    const relative = path.join("projects", "-work", "t1.jsonl");
    const written = path.join(root("old"), relative);
    await fs.mkdir(path.dirname(written), { recursive: true });
    await fs.writeFile(written, "{}\n");
    const id = "noyau-agent-m";
    const sessions = { [id]: { profileId: "alex", assistant: "claude", cwd: dir, claudeAccountId: "new", agentSessionId: "t1", transcriptPath: written } };
    const store = { get: (key) => sessions[key], set: async (key, value) => { sessions[key] = value; } };
    const tmux = new TmuxController({ store, workspaceRoot: dir, claudeConfigForAccount: root });
    const launched = [], checked = [];
    const resumable = tmux.claudeThreadResumable.bind(tmux);
    Object.assign(tmux, {
      run: async () => "", spawn: async (args) => { launched.push(args); }, clearHistory: async () => {}, acceptTrustPrompt: async () => {},
      memoryLaunch: async () => ({ args: [] }), agentSettingsArgs: async () => [], launchEnvironment: async () => [], postLaunch: async () => {},
      claudeThreadResumable: async (key, thread, entry) => { checked.push(entry.transcriptPath); return resumable(key, thread, entry); },
    });
    await tmux.restartAgent({ id, assistant: "claude", cwd: dir, threadId: "t1" });
    assert.deepEqual(checked, [path.join(root("new"), relative)], "the copy in the new account is the one looked for");
    assert.equal(launched[0][launched[0].indexOf("--resume") + 1], "t1");
    assert.equal(sessions[id].transcriptPath, path.join(root("new"), relative));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a restart keeps the agent's chosen model unless another one is asked for", async () => {
  const id = "noyau-claude-1", entry = { profileId: "alex", assistant: "claude", cwd: "/tmp", model: "opus" };
  const tmux = new TmuxController({ store: { get: () => entry, set: async () => {} }, workspaceRoot: "/tmp" });
  const launches = [];
  Object.assign(tmux, { spawn: async (args) => { launches.push(args); }, clearHistory: async () => {}, acceptTrustPrompt: async () => {} });
  const modelOf = (args) => (args.includes("--model") ? args[args.indexOf("--model") + 1] : null);
  // What a permission change sends: no model.
  await tmux.restartAgent({ id, assistant: "claude", cwd: "/tmp", threadId: null, yolo: false });
  await tmux.restartAgent({ id, assistant: "claude", model: "sonnet", cwd: "/tmp", threadId: null });
  await tmux.restartAgent({ id, assistant: "claude", model: null, cwd: "/tmp", threadId: null });
  assert.deepEqual(launches.map(modelOf), ["opus", "sonnet", null]);
});
