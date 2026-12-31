// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { cgroupHeadroomMb } from "./cgroup-memory.js";
import platform from "./platform/index.js";

const MB = 1024;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readMeminfo(file = "/proc/meminfo") {
  const values = {};
  for (const line of (await fs.readFile(file, "utf8")).split("\n")) {
    const match = /^(\w+):\s+(\d+)/.exec(line);
    if (match) values[match[1]] = Number(match[2]);
  }
  const swapTotal = values.SwapTotal || 0;
  return { availableMb: Math.round((values.MemAvailable || 0) / MB), totalMb: Math.round((values.MemTotal || 0) / MB), swapUsedRatio: swapTotal ? (swapTotal - (values.SwapFree || 0)) / swapTotal : 0 };
}

// Outside Linux: same shape, from the platform layer (vm_stat on macOS); null = monitoring disabled.
export async function readPlatformMemory(implementation = platform) {
  const info = await implementation.memoryInfo();
  if (!info?.totalKb) throw new Error("Could not read memory information on this system");
  return { availableMb: Math.round(info.availableKb / MB), totalMb: Math.round(info.totalKb / MB), swapUsedRatio: info.swapTotalKb ? (info.swapTotalKb - info.swapFreeKb) / info.swapTotalKb : 0 };
}

// A limit on the slice Noyau runs in stalls it, agents included, while the machine still has free memory.
async function readLinuxMemory() {
  const [info, headroomMb] = await Promise.all([readMeminfo(), cgroupHeadroomMb()]);
  return { ...info, availableMb: Math.min(info.availableMb, headroomMb), machineAvailableMb: info.availableMb };
}

const defaultRead = platform.capabilities.procfs ? readLinuxMemory : () => readPlatformMemory();

// Full RAM and loaded disk swap: the Linux kernel can crawl to a freeze without ever killing a process.
// So a margin is always kept: below it, no more agent launches and idle agents are put to sleep.
export function memoryLevel({ availableMb, swapUsedRatio }, { tightMb = 2500, criticalMb = 1300 } = {}) {
  if (availableMb < criticalMb || (swapUsedRatio > 0.85 && availableMb < tightMb)) return "critical";
  if (availableMb < tightMb || swapUsedRatio > 0.6) return "tight";
  return "ok";
}

export class MemoryGuard {
  constructor({ read = defaultRead, thresholds = {}, spacingMs = 1000, pollMs = 3000, maxWaitMs = 45_000, hibernate = null, onLevel = null, onReading = null, recoveryMs = 5 * 60_000, now = () => Date.now(), log = console } = {}) {
    Object.assign(this, { read, thresholds, spacingMs, pollMs, maxWaitMs, hibernate, onLevel, onReading, recoveryMs, now, log });
    this.lastLevel = "ok";
    this.pressureAt = -Infinity;
    this.chain = Promise.resolve();
    this.waiting = 0;
  }

  async level() {
    const info = await this.read().catch(() => null);
    const state = info ? { ...info, level: memoryLevel(info, this.thresholds) } : { level: "ok" };
    if (state.level !== "ok") this.pressureAt = this.now();
    return state;
  }

  // Memory is short, or was a few minutes ago: what can wait (the local model) stays unloaded instead of tipping it back.
  async holdsOptionalWork() {
    await this.level();
    return this.now() - this.pressureAt < this.recoveryMs;
  }

  // Launches one by one, slightly spaced (starting a CLI is the RAM peak).
  // Only the critical zone holds a launch, for at most maxWaitMs: in the tight zone the wait (40 s and more) hurt more than it helped.
  gate(label = "agent") {
    const run = this.chain.catch(() => {}).then(async () => {
      const started = Date.now(); let warned = false;
      this.waiting += 1;
      try {
        for (;;) {
          const state = await this.level();
          if (state.level !== "critical" || Date.now() - started > this.maxWaitMs) break;
          if (!warned) { this.log.warn?.(`[memory] delaying launch of ${label}: ${state.availableMb} MB available, ${Math.round(state.swapUsedRatio * 100)}% swap used`); warned = true; }
          if (this.hibernate) await this.hibernate(state).catch((error) => this.log.warn?.(`[memory] hibernation: ${error.message}`));
          await wait(this.pollMs);
        }
      } finally { this.waiting -= 1; }
    });
    this.chain = run.then(() => wait(this.spacingMs));
    return run;
  }

  // Monitoring: in the tight or critical zone, puts idle agents to sleep to regain margin.
  async tick() {
    const state = await this.level();
    this.onReading?.(state);
    // A machine freeze leaves no kernel trace: the journal keeps the last pressure change seen before it.
    if (state.level !== this.lastLevel) { this.onLevel?.(state, this.lastLevel); this.lastLevel = state.level; }
    if (state.level !== "ok" && this.hibernate) await this.hibernate(state);
    return state;
  }
}
