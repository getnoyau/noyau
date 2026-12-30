// SPDX-License-Identifier: AGPL-3.0-only
// No test may reach a real site. The whole Playwright command runs under a system group whose traffic the test machine's firewall keeps
// on the machine (scripts/test-vm/provision.sh): specs, browsers, servers and every program they start. e2e/offline-network.spec.mjs proves it.
import { spawn } from "node:child_process";
import fs from "node:fs";

const GROUP = "noyau-offline";

function offlineGroupId() {
  if (process.platform !== "linux") return null;
  const line = fs.readFileSync("/etc/group", "utf8").split("\n").find((entry) => entry.startsWith(`${GROUP}:`));
  return line ? Number(line.split(":")[2]) : null;
}

/** Starts the same command again under the group, and ends with its exit code. Does nothing in a worker, or on a machine without the group. */
export async function enterOfflineGroup() {
  const group = offlineGroupId();
  if (group === null || process.env.TEST_WORKER_INDEX !== undefined || process.getegid() === group) return;
  const quoted = (word) => `'${word.replaceAll("'", "'\\''")}'`;
  const command = [process.execPath, ...process.execArgv, ...process.argv.slice(1)].map(quoted).join(" ");
  // sg is setuid, so Linux takes TMPDIR away from it: without this, temporary files leave the run's own folder and are never removed.
  const tmp = process.env.TMPDIR ? `env ${quoted(`TMPDIR=${process.env.TMPDIR}`)} ` : "";
  const child = spawn("sg", [GROUP, "-c", `exec ${tmp}${command}`], { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  process.exit(await new Promise((resolve) => { child.on("close", (code) => resolve(code ?? 1)); child.on("error", () => resolve(1)); }));
}
