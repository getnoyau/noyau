// SPDX-License-Identifier: AGPL-3.0-only
import { ancestors, processTable } from "../system-resources.js";

// Time a process gets to exit after SIGTERM before it is killed.
const TERMINATE_GRACE_MS = 2500;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone, or not ours to signal.
  }
}

export async function listPanePids(tmux, sessionId) {
  const { stdout } = await tmux.run(["list-panes", "-s", "-t", `=${sessionId}:`, "-F", "#{pane_pid}"]).catch(() => ({ stdout: "" }));
  return stdout.split("\n").map(Number).filter((pid) => pid > 1);
}

// TERM, then KILL whatever survives; the Noyau server and its ancestors are never targeted.
export async function terminateProcesses(pids) {
  const protectedPids = ancestors(await processTable(), process.pid);
  const targets = [];
  for (const pid of pids) {
    if (pid > 1 && !protectedPids.has(pid)) targets.push(pid);
  }
  for (const pid of targets) signal(pid, "SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, TERMINATE_GRACE_MS));
  const survivors = targets.filter(alive);
  for (const pid of survivors) signal(pid, "SIGKILL");
  return { signalled: targets.length, forced: survivors.length };
}
