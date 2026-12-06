// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeDesignTool, designEnv } from "./claude-design-tool.js";
import { canonicalPath } from "./real-path.js";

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

test("Claude Design tool runs Claude live in the agent folder and returns the reply", async () => {
  const { spawnFn, getExecuted } = createMockSpawn({ output: "CSS et assets créés dans public/images" });
  const store = {
    get(id) {
      if (id === "agent-1") return { cwd: "/home/user/projects/my-app" };
      return null;
    },
  };
  const tool = new ClaudeDesignTool({ claudeBinary: "/usr/bin/claude", store, spawnFn });
  const result = await tool.run({ callerSessionId: "agent-1", prompt: "Crée landing page sombre", fullAccess: true });

  assert.equal(result.success, true);
  assert.equal(result.response, "CSS et assets créés dans public/images");
  assert.equal(result.cwd, canonicalPath("/home/user/projects/my-app"));
  const executed = getExecuted();
  assert.equal(executed.binary, "/usr/bin/claude");
  assert.equal(executed.options.cwd, canonicalPath("/home/user/projects/my-app"));
  assert.match(executed.stdin, /Crée landing page sombre/);
});

test("Claude Design tool resolves the cwd via projectId when available", async () => {
  const { spawnFn, getExecuted } = createMockSpawn({ output: "Design prêt" });
  const store = {
    get(id) {
      if (id === "agent-2") return { projectId: "project-1" };
      return null;
    },
  };
  const projects = {
    get(id) {
      if (id === "project-1") return { rootPath: "/home/user/projects/orbit" };
      return null;
    },
  };
  const tool = new ClaudeDesignTool({ store, projects, spawnFn });
  const result = await tool.run({ callerSessionId: "agent-2", prompt: "Ajuste le logo", fullAccess: true });

  assert.equal(result.cwd, canonicalPath("/home/user/projects/orbit"));
  assert.equal(result.response, "Design prêt");
});

test("Claude Design tool handles errors and empty results cleanly", async () => {
  const { spawnFn: failSpawn } = createMockSpawn({ exitCode: 1, errorOutput: "Erreur modèle" });
  const toolFail = new ClaudeDesignTool({ spawnFn: failSpawn, workspaceRoot: "/home/user" });
  await assert.rejects(() => toolFail.run({ prompt: "test", fullAccess: true }), /Erreur modèle/);

  const { spawnFn: emptySpawn } = createMockSpawn({ output: "" });
  const toolEmpty = new ClaudeDesignTool({ spawnFn: emptySpawn, workspaceRoot: "/home/user" });
  await assert.rejects(() => toolEmpty.run({ prompt: "test", fullAccess: true }), /Claude Design: empty response/);
});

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

test("Claude Design runs with a minimal env: server secrets do not leak", async (t) => {
  const keys = ["NOYAU_FAKE_SECRET", "NOYAU_TOKEN", "NOYAU_ACCESS_TOKEN", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY"];
  for (const key of keys) process.env[key] = "fake-secret-value";
  t.after(() => { for (const key of keys) delete process.env[key]; });
  const { spawnFn, getExecuted } = createMockSpawn();
  const tool = new ClaudeDesignTool({ spawnFn, workspaceRoot: "/home/user" });
  await tool.run({ prompt: "x", fullAccess: true });
  const { env } = getExecuted().options;
  assert.notEqual(env, process.env);
  for (const key of keys) assert.equal(env[key], undefined, key);
  assert.ok(!Object.values(env).includes("fake-secret-value"));
  assert.equal(env.PATH, process.env.PATH);
  assert.equal(env.DISABLE_TELEMETRY, "1");
  assert.deepEqual(Object.keys(designEnv({ PATH: "/bin", HOME: "/h", SESSION_SECRET: "s" })).sort(), ["DISABLE_BUG_COMMAND", "DISABLE_ERROR_REPORTING", "DISABLE_TELEMETRY", "DO_NOT_TRACK", "HOME", "PATH"]);
});


