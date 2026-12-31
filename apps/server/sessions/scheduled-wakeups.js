// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Claude keeps its own timers (ScheduleWakeup, CronCreate) inside its process: asleep, they would never ring.
import fs from "node:fs";
import readline from "node:readline";

const MARKS = ['"scheduledFor"', '"nextFireAt"', '"CronDelete"'];

/** Reads transcript lines in order; `isPending` answers for what is still to ring. */
export class WakeupReader {
  constructor() {
    this.wakeupAtMs = 0;
    /** @type {Map<string, number>} */ this.crons = new Map();
  }

  /** @param {string} line */
  add(line) {
    if (!MARKS.some((mark) => line.includes(mark))) return;
    let entry;
    try { entry = JSON.parse(line); } catch { return; }
    const result = entry.toolUseResult;
    // One wake-up at a time: a new one replaces the last, and 0 cancels it.
    if (typeof result?.scheduledFor === "number") this.wakeupAtMs = result.scheduledFor;
    // A repeated one rings until its age limit, a single one at its time.
    if (result?.id && typeof result.nextFireAt === "number") {
      this.crons.set(String(result.id), result.recurring ? Date.parse(entry.timestamp) + (Number(result.maxAgeMs) || Infinity) : result.nextFireAt);
    }
    for (const block of Array.isArray(entry.message?.content) ? entry.message.content : []) {
      if (block?.type === "tool_use" && block.name === "CronDelete") this.crons.delete(String(block.input?.id));
    }
  }

  /** @param {number} nowMs */
  isPending(nowMs) {
    // A date that cannot be read counts as still to come.
    return this.wakeupAtMs > nowMs || [...this.crons.values()].some((atMs) => !(atMs <= nowMs));
  }
}

export class ScheduledWakeups {
  constructor() {
    // An idle conversation no longer grows: its file is read once.
    /** @type {Map<string, { size: number, mtimeMs: number, reader: WakeupReader }>} */ this.read = new Map();
  }

  /** @param {string} file @param {number} [nowMs] */
  async isPending(file, nowMs = Date.now()) {
    const { size, mtimeMs } = await fs.promises.stat(file);
    let known = this.read.get(file);
    if (known?.size !== size || known.mtimeMs !== mtimeMs) {
      const reader = new WakeupReader();
      for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) reader.add(line);
      known = { size, mtimeMs, reader };
      this.read.set(file, known);
    }
    return known.reader.isPending(nowMs);
  }
}
