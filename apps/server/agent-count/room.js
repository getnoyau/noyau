// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Is there room for one more agent: memory, processor and quota, each against a limit Noyau already has.
import { memoryLevel } from "../memory-guard.js";
import { PACING, accountQuotas, engineCapacity } from "../orchestrator-pacing.js";

const MINUTE_MS = 60_000;
const CLAUDE_WINDOWS = { fiveHour: 300, sevenDay: 10_080 };
// Earlier in a window, a few minutes of work would foretell anything.
const MIN_WINDOW_SHARE = 0.1;

/** @param {any} quota @returns {{ remainingPercent: number, resetsAt: string, windowMinutes: number }[]} */
function timedWindows(quota) {
  const windows = Array.isArray(quota?.windows) ? quota.windows : Object.entries(CLAUDE_WINDOWS).map(([key, windowMinutes]) => ({ ...quota?.[key], windowMinutes }));
  return windows.filter((/** @type {any} */ window) => Number.isFinite(window.remainingPercent) && window.windowMinutes > 0 && Number.isFinite(Date.parse(window.resetsAt || "")));
}

/** At the pace of this window with one more agent, is the reserve reached before the reset? @param {any} quota @param {number} working @param {number} now */
function runsOut(quota, working, now) {
  return timedWindows(quota).some(({ remainingPercent, resetsAt, windowMinutes }) => {
    const leftMs = Date.parse(resetsAt) - now;
    const spentMs = windowMinutes * MINUTE_MS - leftMs;
    if (leftMs <= 0 || spentMs < windowMinutes * MINUTE_MS * MIN_WINDOW_SHARE) return false;
    const pace = ((100 - remainingPercent) / spentMs) * ((working + 1) / Math.max(1, working));
    return pace * leftMs > remainingPercent - PACING.reservePercent;
  });
}

/**
 * memory: a MemoryGuard reading. largestAgentMb: the heaviest agent seen here with its programs, 0 when none was.
 * @param {{ memory: { availableMb?: number, level: string }, thresholds?: object, largestAgentMb: number, loadAvg: number, cores: number,
 *   quotas: any, engine: string, workingOnEngine: number, now?: number }} readings
 * @returns {import("./decision.js").Room}
 */
export function roomForOneMore({ memory, thresholds, largestAgentMb, loadAvg, cores, quotas, engine, workingOnEngine, now = Date.now() }) {
  const capacity = engineCapacity(quotas, engine, { now });
  const accounts = accountQuotas(quotas, engine, undefined);
  // Swap is left out: it stays high on a computer that is doing well.
  const levelAfter = memory.availableMb === undefined ? "ok" : memoryLevel({ availableMb: memory.availableMb - largestAgentMb, swapUsedRatio: 0 }, thresholds);
  return {
    isMemoryHigh: memory.level !== "ok",
    hasMemoryForOne: levelAfter === "ok",
    isProcessorFull: loadAvg > cores,
    quota: {
      isAvailable: capacity.available, isKnown: capacity.known, resetsAt: capacity.resetsAt, workingOnEngine,
      isRunningOut: capacity.known && accounts.every((quota) => runsOut(quota, workingOnEngine, now)),
    },
  };
}
