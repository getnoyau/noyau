// SPDX-License-Identifier: AGPL-3.0-only
const TOP_CONSUMERS = 5;
const READ_TIMEOUT_MS = 3000;

/** Largest processes, RAM and swap together: a swapped-out process is what slows the machine down, though its RAM looks small. */
export function topConsumers({ topMemory = [], topSwap = [] } = {}) {
  const byPid = new Map([...topMemory, ...topSwap].map((entry) => [entry.pid, entry]));
  return [...byPid.values()]
    .map(({ name, agentName, rssMb = 0, swapMb = 0 }) => ({ name, agentName: agentName || null, memoryMb: Math.round(rssMb), swapMb: Math.round(swapMb) }))
    .sort((left, right) => right.memoryMb + right.swapMb - left.memoryMb - left.swapMb)
    .slice(0, TOP_CONSUMERS);
}

/**
 * The machine's memory for Admin. Processes are only read under pressure, and a slow machine still gets its warning:
 * the list is left out when it takes too long.
 */
export async function memoryStatus({ memoryGuard, readResources, timeoutMs = READ_TIMEOUT_MS }) {
  const { level, availableMb = null, totalMb = null, swapUsedRatio = 0 } = await memoryGuard.level();
  let consumers = [];
  if (level !== "ok") {
    let timer;
    const tooLong = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    const snapshot = await Promise.race([Promise.resolve().then(readResources).catch(() => null), tooLong]);
    clearTimeout(timer);
    consumers = topConsumers(snapshot || {});
  }
  return { level, availableMb, totalMb, swapUsedPercent: Math.round(swapUsedRatio * 100), consumers };
}
