// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the runner and relay load tests: percentiles, and CPU and memory of a process from /proc.
import fs from "node:fs/promises";

export const round = (value) => Math.round(value * 10) / 10;

export function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0);
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
}

export async function processUsage(pid) {
  const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const status = await fs.readFile(`/proc/${pid}/status`, "utf8");
  return { cpuSeconds: (Number(fields[11]) + Number(fields[12])) / 100, rssMb: round(Number(status.match(/^VmRSS:\s+(\d+)/m)[1]) / 1024) };
}
