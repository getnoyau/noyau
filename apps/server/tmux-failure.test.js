// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TmuxController, tmuxFailure } from "./tmux.js";

// A stubbed launch still draws its failure screen with real tmux: on a server of this file's own, never the machine's.
// Under /tmp: a socket path has about 100 characters at most.
const sockets = mkdtempSync("/tmp/noyau-tmux-test-");
process.env.TMUX_TMPDIR = sockets;
delete process.env.TMUX;
// At exit, not after the tests: work can still run then, and tmux uses the machine's socket once this folder is gone.
process.on("exit", () => {
  // Session by session on this socket: its server ends with the last one.
  const own = (...args) => execFileSync("tmux", ["-S", `${sockets}/tmux-${process.getuid?.()}/default`, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try { for (const name of own("list-sessions", "-F", "#{session_name}").split("\n").filter(Boolean)) own("kill-session", "-t", `=${name}`); } catch { /* no server was started */ }
  rmSync(sockets, { recursive: true, force: true });
});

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
