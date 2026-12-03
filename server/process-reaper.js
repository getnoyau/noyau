// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === "EPERM"; }
}

export async function waitForPidExit(pid, timeoutMs, { alive = pidAlive, step = 50 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (alive(pid)) {
    if (Date.now() >= deadline) return false;
    await sleep(step);
  }
  return true;
}

// SIGTERM, then SIGKILL once the grace period is over; resolves true when the process is gone.
export async function terminatePid(pid, { timeoutMs = 3000, kill = process.kill.bind(process), alive = pidAlive } = {}) {
  try { kill(pid, "SIGTERM"); } catch { return true; }
  if (await waitForPidExit(pid, timeoutMs, { alive })) return true;
  try { kill(pid, "SIGKILL"); } catch { return true; }
  return waitForPidExit(pid, 1000, { alive });
}

async function cgroupOf(proc, pid) {
  const text = await fs.readFile(path.join(proc, String(pid), "cgroup"), "utf8").catch(() => "");
  // cgroup v2 single line "0::/path"; the root cgroup tells nothing about who started the process.
  const line = text.split("\n").find((entry) => entry.startsWith("0::"));
  const group = line?.slice(3).trim();
  return group && group !== "/" ? group : null;
}

async function envOf(proc, pid, name) {
  const text = await fs.readFile(path.join(proc, String(pid), "environ"), "utf8").catch(() => "");
  const entry = text.split("\0").find((line) => line.startsWith(`${name}=`));
  return entry ? entry.slice(name.length + 1) : "";
}

// tmux attach clients left by a previous Noyau run in this service's cgroup: a fresh process has opened none yet.
// Only clients are matched (process title "tmux: client"), never a tmux server, so agent sessions keep running.
// Clients of another tmux server (another Noyau in the same cgroup, e.g. parallel tests) are left alone.
export async function reapTmuxClients({ proc = "/proc", self = process.pid, kill = process.kill.bind(process), socketArgs = [], tmuxTmpdir = process.env.TMUX_TMPDIR } = {}) {
  const own = await cgroupOf(proc, self);
  if (!own) return 0;
  // Without TMUX_TMPDIR, tmux may fall back to the temp dir later on (see prepareTmuxSocketDir).
  const dirs = tmuxTmpdir ? [tmuxTmpdir] : ["", os.tmpdir()];
  const socket = socketArgs[socketArgs.indexOf("-S") + 1] || "";
  let killed = 0;
  for (const entry of await fs.readdir(proc).catch(() => [])) {
    if (!/^\d+$/.test(entry) || Number(entry) === self) continue;
    const comm = (await fs.readFile(path.join(proc, entry, "comm"), "utf8").catch(() => "")).trim();
    if (comm !== "tmux: client") continue;
    const args = await fs.readFile(path.join(proc, entry, "cmdline"), "utf8").then((text) => text.split("\0"), () => []);
    if (!args.includes("attach-session") || await cgroupOf(proc, entry) !== own) continue;
    if ((args.includes("-S") ? args[args.indexOf("-S") + 1] : "") !== socket) continue;
    if (!dirs.includes(await envOf(proc, entry, "TMUX_TMPDIR"))) continue;
    try { kill(Number(entry), "SIGTERM"); killed += 1; } catch { /* already gone */ }
  }
  return killed;
}

// Live tmux attach terminals (node-pty), closed on shutdown so none outlives the service.
export class TerminalRegistry {
  constructor() { this.terminals = new Set(); }

  track(terminal) {
    this.terminals.add(terminal);
    terminal.onExit?.(() => this.terminals.delete(terminal));
    return terminal;
  }

  get size() { return this.terminals.size; }

  async closeAll(timeoutMs = 2000) {
    const pids = [...this.terminals].map((terminal) => {
      try { terminal.kill("SIGHUP"); } catch { /* already gone */ }
      return terminal.pid;
    }).filter(Boolean);
    this.terminals.clear();
    const results = await Promise.all(pids.map((pid) => waitForPidExit(pid, timeoutMs)));
    pids.forEach((pid, index) => { if (!results[index]) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } } });
    return pids.length;
  }
}
