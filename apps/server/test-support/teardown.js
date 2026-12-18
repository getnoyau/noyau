// SPDX-License-Identifier: AGPL-3.0-only
// Teardown for tests that open servers or processes and write in a temporary folder.
// node:test runs t.after hooks in registration order and skips the rest once one throws: a folder removed first,
// while something still wrote in it (ENOTEMPTY), left the server listening and the test file never exited.
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { jsonWriteStats } from "../json-file.js";
import { flushAllStores } from "../session-store.js";

const TEARDOWN_TIMEOUT_MS = 30_000;
const EXIT_WAIT_MS = 5000;
const WRITES_WAIT_MS = 3000;
const stepsOf = new WeakMap();

// Last registered runs first (the folder, created first, goes last), and every step runs even if one fails.
export function onTeardown(t, step) {
  let steps = stepsOf.get(t);
  if (!steps) {
    steps = [];
    stepsOf.set(t, steps);
    t.after(async () => {
      const errors = [];
      while (steps.length) {
        try { await steps.pop()(); } catch (error) { errors.push(error); }
      }
      if (errors.length) throw errors[0];
    }, { timeout: TEARDOWN_TIMEOUT_MS });
  }
  steps.push(step);
}

export async function closeServer(server) {
  if (!server.listening) return;
  const closed = new Promise((resolve) => server.close(resolve));
  server.closeAllConnections?.();
  await closed;
}

export async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  const force = setTimeout(() => child.kill("SIGKILL"), EXIT_WAIT_MS);
  await exited;
  clearTimeout(force);
}

// Writes nobody awaits (a token's last use, a store) finish before the folder goes.
export async function removeTempDir(dir) {
  await flushAllStores(WRITES_WAIT_MS);
  const deadlineMs = Date.now() + WRITES_WAIT_MS;
  while (jsonWriteStats().inFlight && Date.now() < deadlineMs) await delay(5);
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
