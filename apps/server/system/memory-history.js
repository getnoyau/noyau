// SPDX-License-Identifier: AGPL-3.0-only
const STEP_MS = 60_000;
const SPAN_MS = 60 * STEP_MS;

/** Share of the memory in use over the last hour, one point a minute. Fed by the memory guard's own readings: it reads nothing itself. */
export class MemoryHistory {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.points = [];
  }

  record({ totalMb, availableMb, machineAvailableMb = availableMb } = {}) {
    if (!(totalMb > 0) || !Number.isFinite(machineAvailableMb)) return;
    const at = this.now();
    if (at - (this.points.at(-1)?.at ?? -Infinity) < STEP_MS) return;
    this.points.push({ at, percent: Math.round(((totalMb - machineAvailableMb) / totalMb) * 100) });
    this.points = this.points.filter((point) => at - point.at <= SPAN_MS);
  }

  // Filtered again: a machine that slept, or a guard that stopped, must not show an old hour as the last one.
  list() {
    const now = this.now();
    return this.points.filter((point) => now - point.at <= SPAN_MS);
  }
}
