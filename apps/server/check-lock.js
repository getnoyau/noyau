// SPDX-License-Identifier: AGPL-3.0-only
// One test or build check at a time on the machine, shared by the repository's Stop hook (scripts/hooks/stop-check.mjs)
// and the guardrail finish checks: many agents stopping together ran the machine out of memory.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CHECK_LOCK_FILE = path.join(os.tmpdir(), "noyau-stop-check.lock");
export const CHECK_LOCK_WAIT_MS = Number(process.env.NOYAU_STOP_LOCK_WAIT_MS) || 300_000;

const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};

/** One attempt: a release function, or null while a live process holds the lock. A dead holder's lock is taken over. */
export function tryLock(file = CHECK_LOCK_FILE, { pid = process.pid, alive = pidAlive } = {}) {
  for (;;) {
    try {
      fs.writeFileSync(file, String(pid), { flag: "wx" });
      return () => { try { if (fs.readFileSync(file, "utf8") === String(pid)) fs.rmSync(file, { force: true }); } catch { /* already gone */ } };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    let owner = 0;
    try { owner = Number(fs.readFileSync(file, "utf8")); } catch { continue; }
    if (owner && alive(owner)) return null;
    fs.rmSync(file, { force: true });
  }
}

/** Blocking wait, for one-shot hook processes. Returns a release function, or null when still held after waitMs. */
export function acquireLock(file = CHECK_LOCK_FILE, { waitMs = CHECK_LOCK_WAIT_MS, pollMs = 500, pid = process.pid, alive = pidAlive } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const release = tryLock(file, { pid, alive });
    if (release) return release;
    if (Date.now() >= deadline) return null;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(pollMs, Math.max(1, deadline - Date.now())));
  }
}

/** Same wait without blocking the event loop, for the server. */
export async function acquireLockAsync(file = CHECK_LOCK_FILE, { waitMs = CHECK_LOCK_WAIT_MS, pollMs = 500, pid = process.pid, alive = pidAlive } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const release = tryLock(file, { pid, alive });
    if (release) return release;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(1, deadline - Date.now()))));
  }
}
