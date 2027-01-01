// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeDesignTool } from "./claude-design-tool.js";

function createMockSpawn({ output = "Maquette et images générées", exitCode = 0, errorOutput = "" } = {}) {
  let executed = null;
  const spawnFn = (binary, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = {
      end(data) {
        executed = { binary, args, options, stdin: data };
        process.nextTick(() => {
          if (output) child.stdout.emit("data", Buffer.from(output));
          if (errorOutput) child.stderr.emit("data", Buffer.from(errorOutput));
          child.emit("close", exitCode);
        });
      },
    };
    return child;
  };
  return { spawnFn, getExecuted: () => executed };
}

test("Claude Design refuses a caller without full access and never spawns", async () => {
  const { spawnFn, getExecuted } = createMockSpawn();
  const tool = new ClaudeDesignTool({ spawnFn, workspaceRoot: "/home/user" });
  for (const fullAccess of [undefined, false, "true", 1]) {
    await assert.rejects(() => tool.run({ prompt: "test", fullAccess }), (error) => error.statusCode === 403, String(fullAccess));
  }
  assert.equal(getExecuted(), null);
});

test("Claude Design refuses a working dir that escapes the caller's folder through a symlink", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-design-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const agent = path.join(tmp, "agent"); const other = path.join(tmp, "other-account");
  fs.mkdirSync(agent); fs.mkdirSync(other);
  fs.symlinkSync(other, path.join(agent, "link"));
  const { spawnFn, getExecuted } = createMockSpawn();
  const tool = new ClaudeDesignTool({ spawnFn, workspaceRoot: tmp });
  await assert.rejects(() => tool.run({ cwd: path.join(agent, "link"), prompt: "x", fullAccess: true, allowedRoot: agent }), (error) => error.statusCode === 403);
  await assert.rejects(() => tool.run({ cwd: path.join(agent, "link", "sub"), prompt: "x", fullAccess: true, allowedRoot: agent }), (error) => error.statusCode === 403);
  assert.equal(getExecuted(), null);
  const result = await tool.run({ cwd: agent, prompt: "x", fullAccess: true, allowedRoot: agent });
  assert.equal(result.cwd, fs.realpathSync(agent));
});
