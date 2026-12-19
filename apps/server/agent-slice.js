// SPDX-License-Identifier: AGPL-3.0-only
// Memory ceiling shared by the agents (setting agent-memory-limit). Past it the kernel slows the agents down and swaps
// them first, instead of the browser and the Noyau server that live in the same app.slice. It slows, it never kills.
// Each agent is moved right after its start, so agents already running are left alone, and a failure leaves the agent where it was.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
// The dash nests it: app-noyauagents.slice is a child of app.slice and stays under that slice's own limits.
export const AGENT_SLICE = "app-noyauagents.slice";
const COMMAND_TIMEOUT_MS = 10_000;
const SCOPE_POLL_MS = 10;
const PANE_SCOPE = /\/tmux-spawn-[\w-]+\.scope$/;
const MAX_ROUNDS = 5;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** "50%" of the machine's memory, "8G" or "6000M", in MB; null when empty. */
export function memoryLimitMb(value, totalMb = os.totalmem() / 2 ** 20) {
  const [, amount, unit] = /^(\d+(?:\.\d+)?)([%GM])$/.exec(String(value || "")) || [];
  if (!amount) return null;
  return Math.round(Number(amount) * (unit === "%" ? totalMb / 100 : unit === "G" ? 1024 : 1));
}

export class AgentSlice {
  constructor({ limit = "", totalMb = undefined, run = (file, args) => execFileAsync(file, args, { timeout: COMMAND_TIMEOUT_MS }), proc = "/proc", cgroupRoot = "/sys/fs/cgroup", scopeWaitMs = 1000, log = console } = {}) {
    Object.assign(this, { run, proc, cgroupRoot, scopeWaitMs, log });
    this.limitMb = memoryLimitMb(limit, totalMb);
    this.prepared = null;
    this.count = 0;
  }

  setHigh(value) {
    return this.run("systemctl", ["--user", "set-property", "--runtime", AGENT_SLICE, `MemoryHigh=${value}`]);
  }

  // Once per Noyau run: a limit lifted by hand stays lifted until the next start.
  prepare() {
    this.prepared ??= this.setHigh(`${this.limitMb}M`).catch((error) => { this.prepared = null; throw error; });
    return this.prepared;
  }

  // Setting removed: agents still in the slice are freed at the next start, without restarting them.
  async liftWhenUnset() {
    if (this.limitMb) return false;
    const { stdout } = await this.run("systemctl", ["--user", "show", AGENT_SLICE, "-p", "MemoryHigh", "--value"]).catch(() => ({ stdout: "" }));
    if (!/^\d+$/.test(stdout.trim())) return false;
    await this.setHigh("infinity");
    return true;
  }

  async cgroupOf(pid) {
    const text = await fs.readFile(`${this.proc}/${pid}/cgroup`, "utf8").catch(() => "");
    return /^0::(.+)$/m.exec(text)?.[1] || "";
  }

  // tmux gives a pane its own scope just after it answers. A pane that never gets one shares the tmux server's, whose
  // other processes are not this agent's: it stays where it is.
  async paneScope(pid) {
    const deadline = Date.now() + this.scopeWaitMs;
    for (;;) {
      const cgroup = await this.cgroupOf(pid);
      if (PANE_SCOPE.test(cgroup)) return cgroup;
      if (!cgroup || Date.now() >= deadline) return null;
      await pause(SCOPE_POLL_MS);
    }
  }

  async processesIn(cgroup) {
    const text = await fs.readFile(`${this.cgroupRoot}${cgroup}/cgroup.procs`, "utf8").catch(() => "");
    return text.split("\n").filter(Boolean);
  }

  // One scope per round: systemd takes processes into a new scope, never into an existing one.
  async startScope(pids) {
    const unit = `noyau-agent-${Date.now().toString(36)}-${(this.count += 1)}.scope`;
    await this.run("busctl", ["--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager", "StartTransientUnit",
      "ssa(sv)a(sa(sv))", unit, "fail", "3", "PIDs", "au", String(pids.length), ...pids, "Slice", "s", AGENT_SLICE, "CollectMode", "s", "inactive-or-failed", "0"]);
  }

  // systemd answers before it has moved anything: waits until none of these processes is left in the old cgroup.
  async waitUntilMoved(cgroup, pids) {
    const deadline = Date.now() + this.scopeWaitMs;
    while (Date.now() < deadline) {
      const left = new Set(await this.processesIn(cgroup));
      if (!pids.some((pid) => left.has(pid))) return;
      await pause(SCOPE_POLL_MS);
    }
  }

  /** Moves a pane that just started, with every process of its own tmux scope. Returns true once they are all in the slice. */
  async place(pid) {
    if (!this.limitMb || !(pid > 1)) return false;
    let failure = null;
    try {
      const cgroup = await this.paneScope(pid);
      if (!cgroup) return false;
      await this.prepare();
      // Again for what was forked, or had just ended, during the previous round.
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        const pids = await this.processesIn(cgroup);
        if (!pids.length) return (await this.cgroupOf(pid)).includes(`/${AGENT_SLICE}/`);
        failure = await this.startScope(pids).then(() => null, (error) => error);
        if (!failure) await this.waitUntilMoved(cgroup, pids);
      }
      failure ||= new Error("some processes could not be moved");
    } catch (error) { failure = error; }
    this.log.warn?.(`[agents] memory limit not applied to this agent: ${failure.message}`);
    return false;
  }
}
