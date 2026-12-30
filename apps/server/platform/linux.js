// SPDX-License-Identifier: AGPL-3.0-only
// Linux: everything comes from /proc and /sys, as before the platform layer (behavior unchanged).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as systemd from "./service-systemd.js";

const execFileAsync = promisify(execFile);
const PAGE_KB = 4;
export const name = "linux";
export const TICKS_PER_SECOND = 100;
export const procRoot = "/proc";
export const capabilities = { processes: true, processEnv: true, openFiles: true, procfs: true, priority: true, threadPriority: true, oomScore: true, swappiness: true, systemd: true, service: "systemd" };

// /proc/<pid>/stat: the name may contain spaces, so we restart from the last parenthesis.
export function parseStat(text) {
  const close = text.lastIndexOf(")");
  if (close < 0) return null;
  const fields = text.slice(close + 2).split(" ");
  return {
    name: text.slice(text.indexOf("(") + 1, close),
    ppid: Number(fields[1]),
    ticks: Number(fields[11]) + Number(fields[12]),
    rssKb: Number(fields[21]) * PAGE_KB,
    startTicks: Number(fields[19]),
  };
}

const pids = async (proc) => (await fs.readdir(proc).catch(() => [])).filter((entry) => /^\d+$/.test(entry));

// Map pid -> { name, ppid, ticks (1/100 s), rssKb }
export async function listProcesses({ proc = procRoot } = {}) {
  const result = new Map();
  await Promise.all((await pids(proc)).map(async (pid) => {
    const stat = parseStat(await fs.readFile(path.join(proc, pid, "stat"), "utf8").catch(() => ""));
    if (stat) result.set(Number(pid), { name: stat.name, ppid: stat.ppid, ticks: stat.ticks, rssKb: stat.rssKb });
  }));
  return result;
}

// [{ pid, args: "full command" }] in one pass.
export async function listCommands({ proc = procRoot } = {}) {
  const result = [];
  for (const pid of await pids(proc)) {
    const args = await processArgs(Number(pid), { proc });
    if (args.length) result.push({ pid: Number(pid), args: args.join(" ").trim() });
  }
  return result;
}

export async function processArgs(pid, { proc = procRoot } = {}) {
  const text = await fs.readFile(path.join(proc, String(pid), "cmdline"), "utf8").catch(() => "");
  const parts = text ? text.split("\0") : [];
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

export async function processCommand(pid, options) {
  return (await fs.readFile(path.join(options?.proc || procRoot, String(pid), "cmdline"), "utf8").catch(() => "")).replace(/\0+/g, " ").trim();
}

// « KEY=value » list, or null if unreadable (process ended or owned by another user).
export async function processEnv(pid, { proc = procRoot } = {}) {
  return fs.readFile(path.join(proc, String(pid), "environ"), "utf8").then((text) => text.split("\0").filter(Boolean), () => null);
}

// pid -> value of one variable, among the processes this user may read.
export async function processesWithEnv(name, { proc = procRoot } = {}) {
  const found = new Map();
  for (const pid of await pids(proc)) {
    const entry = (await processEnv(Number(pid), { proc }))?.find((item) => item.startsWith(`${name}=`));
    if (entry) found.set(Number(pid), entry.slice(name.length + 1));
  }
  return found;
}

export async function processCwd(pid, { proc = procRoot } = {}) {
  return fs.readlink(path.join(proc, String(pid), "cwd")).catch(() => null);
}

export async function childPids(pid, { proc = procRoot } = {}) {
  return (await fs.readFile(path.join(proc, String(pid), "task", String(pid), "children"), "utf8").catch(() => "")).trim().split(/\s+/).filter(Boolean).map(Number);
}

export async function openFiles(pid, { proc = procRoot } = {}) {
  const dir = path.join(proc, String(pid), "fd");
  const result = [];
  for (const fd of await fs.readdir(dir).catch(() => [])) {
    const target = await fs.readlink(path.join(dir, fd)).catch(() => "");
    if (target) result.push(target);
  }
  return result;
}

export async function processSwapKb(pid, { proc = procRoot } = {}) {
  const match = (await fs.readFile(path.join(proc, String(pid), "status"), "utf8").catch(() => "")).match(/^VmSwap:\s+(\d+)/m);
  return match ? Number(match[1]) : 0;
}

let bootSeconds = null;
export async function processStartMs(pid, { proc = procRoot } = {}) {
  bootSeconds ??= Number((await fs.readFile(path.join(proc, "stat"), "utf8").catch(() => "")).match(/^btime (\d+)/m)?.[1]) || null;
  const stat = parseStat(await fs.readFile(path.join(proc, String(pid), "stat"), "utf8").catch(() => ""));
  return stat && Number.isFinite(stat.startTicks) && bootSeconds ? (bootSeconds + stat.startTicks / TICKS_PER_SECOND) * 1000 : null;
}

export function parseMeminfo(text) {
  const values = {};
  for (const line of String(text).split("\n")) {
    const match = line.match(/^(\w+):\s+(\d+)/);
    if (match) values[match[1]] = Number(match[2]);
  }
  if (!values.MemTotal) return null;
  return { totalKb: values.MemTotal, availableKb: values.MemAvailable ?? values.MemFree ?? 0, swapTotalKb: values.SwapTotal || 0, swapFreeKb: values.SwapFree || 0 };
}

// { totalKb, availableKb, swapTotalKb, swapFreeKb } or null
export async function memoryInfo({ file = path.join(procRoot, "meminfo") } = {}) {
  return parseMeminfo(await fs.readFile(file, "utf8").catch(() => ""));
}

export function parseCpuLine(text) {
  const line = String(text).split("\n").find((l) => l.startsWith("cpu "));
  if (!line) return null;
  const parts = line.trim().split(/\s+/).slice(1).map(Number);
  return { idle: (parts[3] || 0) + (parts[4] || 0), total: parts.reduce((a, b) => a + b, 0) };
}

export async function cpuTimes({ file = path.join(procRoot, "stat") } = {}) {
  return parseCpuLine(await fs.readFile(file, "utf8").catch(() => ""));
}

export async function swappiness() {
  const value = Number((await fs.readFile("/proc/sys/vm/swappiness", "utf8").catch(() => "")).trim() || NaN);
  return Number.isFinite(value) ? value : null;
}

// Lowers a process's priority (never the reverse): per-thread nice, and oom_score_adj to target the agent before Noyau.
export async function lowerPriority(pid, { nice = 5, oomScoreAdj = 500, proc = procRoot, getPriority = os.getPriority, setPriority = os.setPriority } = {}) {
  // On Linux, nice is per thread: an already running Node would otherwise keep its threads at 0.
  const tids = (await fs.readdir(path.join(proc, String(pid), "task")).catch(() => [])).map(Number).filter(Boolean);
  let reniced = false;
  for (const tid of tids.length ? tids : [pid]) {
    try {
      if (getPriority(tid) < nice) { setPriority(tid, nice); reniced = true; }
    } catch { /* process ended in the meantime */ }
  }
  let oom = false;
  if (oomScoreAdj !== null) {
    const oomFile = path.join(proc, String(pid), "oom_score_adj");
    const current = Number(await fs.readFile(oomFile, "utf8").catch(() => "NaN"));
    oom = Number.isFinite(current) && current < oomScoreAdj && await fs.writeFile(oomFile, String(oomScoreAdj)).then(() => true, () => false);
  }
  return { reniced, oom };
}

export async function isProcessRunning(processName, { run = execFileAsync } = {}) {
  return run("pgrep", ["-x", processName], { timeout: 2000 }).then(() => true, () => false);
}

export async function networkInterfaceNames({ netDir = "/sys/class/net" } = {}) {
  return fs.readdir(netDir).catch(() => Object.keys(os.networkInterfaces()));
}

export const isWsl = (env = process.env, release = os.release()) => Boolean(env.WSL_DISTRO_NAME) || /microsoft/i.test(release);

export function openUrlCommand(url, { env = process.env } = {}) {
  // Under WSL2, the browser is on the Windows side.
  if (isWsl(env)) return ["cmd.exe", ["/c", "start", "", url.replace(/&/g, "^&")]];
  return ["xdg-open", [url]];
}

// Disk scan command (folder sizes): low disk and CPU priority.
export const diskScanCommand = () => ["ionice", ["-c3", "nice", "-n19", "du", "-x", "-k", "-d", "6", "-t", "100M", "/"]];

export const service = systemd;
