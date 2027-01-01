// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { freePort, root, startServer } from "./test-support/real-server.js";
import { shortTmpDir } from "./test-support/short-tmp.js";
import { killTmuxServer } from "./test-support/killed.js";

// Fake docker, xset and gdbus that only log their calls: a test server must never reach the host's tools.
async function fakeTools() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-fake-tools-"));
  const log = path.join(dir, "calls.log");
  for (const tool of ["docker", "xset", "gdbus"]) {
    const output = tool === "docker" ? "printf 'c1\\tshop\\tUp 2 hours\\t\\n'" : "true";
    await fs.writeFile(path.join(dir, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\n${output}\n`, { mode: 0o755 });
  }
  return { bin: dir, calls: () => fs.readFile(log, "utf8").catch(() => ""), cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("a server started like access-routes never pauses containers or turns the screen off", { timeout: 120_000 }, async (t) => {
  const tools = await fakeTools();
  t.after(tools.cleanup);
  // NOYAU_POWER left empty: NODE_ENV=test and the temp data folder alone must turn sleep mode off.
  const server = await startServer(t, { env: { PATH: `${tools.bin}:${process.env.PATH}`, NOYAU_POWER: "" } });
  const sleep = await server.alex("POST", "/api/system/power/sleep", { json: { force: true } });
  assert.equal(sleep.status, 200);
  assert.equal(sleep.data.sleeping, false);
  assert.equal(sleep.data.disabled, true);
  const status = await server.alex("GET", "/api/system/power");
  assert.equal(status.data.canSleep, false);
  await server.alex("POST", "/api/system/power/wake", { json: {} });
  assert.equal(await tools.calls(), "");
});

test("a test server exits when the test process that started it is killed", { timeout: 120_000 }, async (t) => {
  const dir = await shortTmpDir("noyau-orphan-");
  const data = path.join(dir, "data");
  await Promise.all(["home", "tmux", "data"].map((name) => fs.mkdir(path.join(dir, name), { recursive: true })));
  const env = { PATH: process.env.PATH, HOME: path.join(dir, "home"), TMUX_TMPDIR: path.join(dir, "tmux"), NOYAU_POWER: "off", NOYAU_DATA_DIR: data, PORT: String(await freePort()), NOYAU_HTTPS_PORT: String(await freePort()), HOST: "127.0.0.1", NOYAU_PERSONAL_CORE_AGENTS: "0" };
  const log = path.join(dir, "server.log");
  // Stands for the test process: it starts the server, then dies without any cleanup.
  const parent = spawn(process.execPath, ["-e", `
    const fs = require("node:fs");
    const out = fs.openSync(${JSON.stringify(log)}, "a");
    const child = require("node:child_process").spawn(process.execPath, ["apps/server/index.js"], { cwd: ${JSON.stringify(root)}, env: ${JSON.stringify(env)}, stdio: ["ignore", out, out] });
    console.log(child.pid);
    setInterval(() => {}, 1000);
  `], { stdio: ["ignore", "pipe", "ignore"] });
  const serverPid = Number(await new Promise((resolve) => parent.stdout.once("data", (chunk) => resolve(String(chunk).trim()))));
  t.after(async () => {
    if (alive(serverPid)) process.kill(serverPid, "SIGKILL");
    killTmuxServer(env);
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const until = async (check, timeoutMs) => { const end = Date.now() + timeoutMs; while (Date.now() < end) { if (await check()) return true; await new Promise((resolve) => setTimeout(resolve, 100)); } return false; };
  assert.ok(await until(async () => (await fs.readFile(log, "utf8").catch(() => "")).includes("Test instance"), 60_000), "server never started");
  parent.kill("SIGKILL");
  assert.ok(await until(() => !alive(serverPid), 15_000), "server still running after its parent died");
});
