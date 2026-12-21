// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { freePort, root } from "./test-support/real-server.js";

// Long enough for a loaded machine to exit once the port was refused.
const EXIT_GRACE_MS = 8_000;

test("a server whose port is taken exits with a failure instead of running unreachable", { timeout: 60_000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-port-in-use-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  for (const name of ["home", "tmux", "data"]) await fs.mkdir(path.join(dir, name));
  const other = net.createServer();
  t.after(() => other.close());
  const port = await new Promise((resolve) => { other.listen(0, "127.0.0.1", () => resolve(other.address().port)); });
  const env = { PATH: process.env.PATH, HOME: path.join(dir, "home"), TMUX_TMPDIR: path.join(dir, "tmux"), NOYAU_POWER: "off", NOYAU_DATA_DIR: path.join(dir, "data"), PORT: String(port), NOYAU_HTTPS_PORT: String(await freePort()), HOST: "127.0.0.1", NODE_ENV: "test", NOYAU_PERSONAL_CORE_AGENTS: "0" };
  const child = spawn(process.execPath, ["apps/server/index.js"], { cwd: root, env, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "", deadline;
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    if (/EADDRINUSE/.test(stderr)) deadline ??= setTimeout(() => child.kill("SIGKILL"), EXIT_GRACE_MS);
  });
  const [code, signal] = await new Promise((resolve) => { child.once("exit", (...result) => resolve(result)); });
  clearTimeout(deadline);
  assert.deepEqual([code, signal], [1, null], stderr.slice(-500));
  assert.match(stderr, /EADDRINUSE/);
});
