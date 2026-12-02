// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { TmuxController } from "./tmux.js";

const controller = (options = {}) => new TmuxController({ store: { get: () => null }, workspaceRoot: "/tmp", ...options });

test("tmux clients get the allowlist, never Noyau's own variables", () => {
  process.env.NOYAU_TEST_SECRET_FOR_TMUX = "secret";
  try {
    const env = controller().clientEnv();
    assert.equal(env.NOYAU_TEST_SECRET_FOR_TMUX, undefined);
    assert.equal(env.PATH, process.env.PATH);
  } finally {
    delete process.env.NOYAU_TEST_SECRET_FOR_TMUX;
  }
});

test("a running server's disallowed variables are dropped once, by name", async () => {
  const tmux = controller();
  const calls = [];
  tmux.run = async (args) => { calls.push(args); return { stdout: args[0] === "show-environment" ? "PATH=/usr/bin\nNOYAU_TOKEN=secret\nLANG=C\n" : "" }; };
  await tmux.scrubServerEnv();
  await tmux.scrubServerEnv();
  assert.deepEqual(calls, [["show-environment", "-g"], ["set-environment", "-g", "-u", "NOYAU_TOKEN"]]);
});

test("isolation: the agent user's socket, readable agent files, and a fail-closed server check", async () => {
  const isolated = controller({ isolation: { tmuxSocket: "/run/noyau-agent/tmux.sock", runnerSocket: "/nonexistent/runner.sock" } });
  assert.deepEqual(isolated.socketArgs(), ["-S", "/run/noyau-agent/tmux.sock"]);
  assert.deepEqual([isolated.agentFileMode(), isolated.agentFileMode(true), isolated.agentDirMode(true)], [0o640, 0o750, 0o770]);
  assert.deepEqual([controller().agentFileMode(), controller().socketArgs()], [0o600, []]);
  isolated.socketDirReady = Promise.resolve();
  await assert.rejects(isolated.ensureServer(), (error) => error.statusCode === 503);
});
