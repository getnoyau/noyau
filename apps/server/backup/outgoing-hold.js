// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// After a restore, this Noyau does nothing outward on its own (publish, message, run a schedule, wake an agent) until
// the person turns it on: the machine it was copied from may still be doing the same. One file says so, read at start.
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { backupError } from "./format.js";

export const HOLD_FILE = "outgoing-hold.json";

function read(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; return { since: null }; }
  // A damaged file still means "held": the safe side.
  try { return { since: JSON.parse(text).since || null }; } catch { return { since: null }; }
}

/** @param {string} dataDir @param {{ log?: (label: string, error: Error) => unknown }} [options] */
export function createOutgoingHold(dataDir, { log = () => {} } = {}) {
  const file = path.join(dataDir, HOLD_FILE);
  let hold = read(file);
  // False while a hold taken here is not on disk yet.
  let written = hold !== null;
  /** @type {{ label: string, run: () => unknown }[]} */
  const waiting = [];
  return {
    current: () => hold,
    held: () => hold !== null,
    /** Runs a service's start now, or when the person turns outgoing actions on. */
    start(label, run) { if (hold) waiting.push({ label, run }); else run(); },
    /** Stops outward actions from now on: another machine took over. */
    async engage() {
      // Already held on disk: the file stays as written, with the copy a restore named in it.
      if (written) return;
      // On at once, whatever the disk says; a write that failed is tried again at the next call.
      hold ||= { since: new Date().toISOString() };
      await fs.writeFile(file, `${JSON.stringify(hold)}\n`, { mode: 0o600 });
      written = true;
    },
    assertAllowed() { if (hold) throw backupError("outgoing-paused", "Outgoing actions are paused since a restore. Turn them on in Administration > Storage and backups.", 409); },
    async release() {
      await fs.rm(file, { force: true });
      hold = null;
      written = false;
      for (const { label, run } of waiting.splice(0)) {
        try { await run(); } catch (error) { log(label, /** @type {Error} */ (error)); }
      }
    },
  };
}
