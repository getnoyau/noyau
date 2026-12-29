// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const RETRY_MS = 20;
// Held for a few milliseconds: older than this, its process died while holding it.
const STALE_MS = 10_000;
const WAIT_MS = 15_000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Runs a short read-change-write of `file` alone, across processes too: agents write through scripts/noyau-file.mjs
 * while the server serves the app.
 * @template T
 * @param {string} file
 * @param {() => Promise<T>} task
 * @param {{ staleMs?: number, waitMs?: number }} [options]
 * @returns {Promise<T>}
 */
export async function withFileLock(file, task, { staleMs = STALE_MS, waitMs = WAIT_MS } = {}) {
  const lock = `${file}.lock`;
  const token = crypto.randomUUID();
  const deadline = Date.now() + waitMs;
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  while (!(await acquire(lock, token))) {
    if (Date.now() > deadline) throw new Error(`${path.basename(file)} is busy. Try again.`);
    if (await isStale(lock, staleMs)) await removeStale(lock, token, staleMs);
    else await wait(RETRY_MS);
  }
  try {
    return await task();
  } finally {
    // Taken over as stale meanwhile: it is no longer ours to remove.
    if (await fs.readFile(lock, "utf8").catch(() => null) === token) await fs.rm(lock, { force: true });
  }
}

async function isStale(file, staleMs) {
  const stat = await fs.stat(file).catch(() => null);
  return Boolean(stat) && Date.now() - stat.mtimeMs > staleMs;
}

// Two waiters can see the same stale lock. They remove it one at a time and look again first: otherwise the second
// removes the lock the first one has just taken.
async function removeStale(lock, token, staleMs) {
  const breaker = `${lock}.break`;
  if (!(await acquire(breaker, token))) {
    // Its holder died while removing the lock.
    if (await isStale(breaker, staleMs)) await fs.rm(breaker, { force: true });
    else await wait(RETRY_MS);
    return;
  }
  try {
    if (await isStale(lock, staleMs)) await fs.rm(lock, { force: true });
  } finally {
    await fs.rm(breaker, { force: true });
  }
}

async function acquire(lock, token) {
  try {
    await fs.writeFile(lock, token, { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}
