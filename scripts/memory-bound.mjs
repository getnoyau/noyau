// SPDX-License-Identifier: AGPL-3.0-only
// Test suites and builds run in a memory-capped systemd scope: past the cap only they are killed,
// instead of the whole machine swapping into a freeze with every agent on it.
import { spawnSync } from "node:child_process";
import os from "node:os";

export function memoryBoundCommand(command, { env = process.env, platform = process.platform, totalMb = Math.round(os.totalmem() / 2 ** 20), probe = () => spawnSync("systemd-run", ["--user", "--scope", "--quiet", "true"], { stdio: "ignore" }).status === 0 } = {}) {
  if (platform !== "linux" || env.NOYAU_JOB_MEMORY === "off" || !probe()) return command;
  const maxMb = Number(env.NOYAU_JOB_MEMORY_MAX_MB) || Math.max(2048, Math.round(totalMb * 0.4));
  return ["systemd-run", "--user", "--scope", "--quiet", "--collect", "-p", `MemoryHigh=${Math.round(maxMb * 0.85)}M`, "-p", `MemoryMax=${maxMb}M`, "-p", "MemorySwapMax=512M", "--", ...command];
}
