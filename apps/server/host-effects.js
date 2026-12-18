// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Test servers (unit, e2e, evals) start a full Noyau: they must never act on the machine the live instance runs on.
// Resolves symlinks of the nearest existing ancestor (macOS: /var -> /private/var) for a folder not created yet.
const real = (target) => {
  const missing = [];
  for (let current = path.resolve(target); ; current = path.dirname(current)) {
    try { return path.join(fs.realpathSync(current), ...missing.reverse()); } catch {
      if (path.dirname(current) === current) return path.resolve(target);
      missing.push(path.basename(current));
    }
  }
};
const inside = (child, parent) => { const relative = path.relative(parent, child); return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative)); };

// A test instance: NODE_ENV=test, or a data folder under the temp folder (where every test harness creates it).
export function isTestInstance({ env = process.env, dataDir, tmpdir = os.tmpdir() } = {}) {
  if (env.NODE_ENV === "test") return true;
  return Boolean(dataDir) && inside(real(dataDir), real(tmpdir));
}

// Sleep mode pauses Docker containers and turns the screen off: live instance only. NOYAU_POWER=off|on forces it.
export function powerAllowed({ env = process.env, testInstance }) {
  if (env.NOYAU_POWER === "off") return false;
  if (env.NOYAU_POWER === "on") return true;
  return !testInstance;
}

// A test server whose test process died (killed, timed out) exits instead of living on: its parent pid changes.
export function exitWithParent({ ppid = () => process.ppid, exit = (code) => process.exit(code), intervalMs = 2000 } = {}) {
  const parent = ppid();
  const timer = setInterval(() => { if (ppid() !== parent) { console.warn(`Test server: parent ${parent} is gone, exiting.`); exit(0); } }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
