// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runConfig } from "./cli-config.js";
import { writeServerConfig, readServerConfig } from "./server-config.js";

async function withData(fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-cli-config-"));
  try { await fn(dataDir); } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
}
const implementation = { service: { status: async () => ({ installed: false }) } };
const quiet = () => {};

test("moving back to the port the running Noyau listens on is allowed, even if server.json says another", () => withData(async (dataDir) => {
  await writeServerConfig(dataDir, { port: 4244 });
  const code = await runConfig({ args: ["set", "port", "4242"], dataDir, implementation, env: {}, log: quiet, noRestart: true, isFree: async () => false, probe: async (port) => (port === 4242 ? "https://localhost:4242" : null) });
  assert.equal(code, 0);
  assert.equal((await readServerConfig(dataDir)).port, 4242);
}));

test("a port held by another program is still refused", () => withData(async (dataDir) => {
  await writeServerConfig(dataDir, { port: 4244 });
  const lines = [];
  const code = await runConfig({ args: ["set", "port", "4250"], dataDir, implementation, env: {}, log: (line) => lines.push(line), noRestart: true, isFree: async (port) => port !== 4250, probe: async () => null });
  assert.equal(code, 1);
  assert.match(lines.join("\n"), /already in use/);
  assert.equal((await readServerConfig(dataDir)).port, 4244);
}));
