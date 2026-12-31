// SPDX-License-Identifier: AGPL-3.0-only
// macOS: no /proc; ps, vm_stat, sysctl and lsof provide the essentials.
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as launchd from "./service-launchd.js";

const execFileAsync = promisify(execFile);
const out = (run, cmd, args, timeout = 5000) => run(cmd, args, { timeout, maxBuffer: 32 * 1024 * 1024 }).then(({ stdout }) => String(stdout), () => "");
export const name = "darwin";
export const TICKS_PER_SECOND = 100;
export const procRoot = null;
// Environment of another process: costly (one ps per pid), reserved for one-off calls.
export const capabilities = { processes: true, processEnv: true, openFiles: true, procfs: false, priority: true, threadPriority: false, oomScore: false, swappiness: false, systemd: false, service: "launchd" };

// ps CPU time: « 12:34.56 », « 1:02:03 » or « 2-01:02:03 » -> hundredths of a second.
export function parsePsTime(value) {
  const [days, rest] = String(value).includes("-") ? String(value).split("-") : ["0", String(value)];
  const seconds = rest.split(":").map(Number).reduce((total, part) => total * 60 + part, 0);
  return Number.isFinite(seconds) ? Math.round((Number(days) * 86400 + seconds) * TICKS_PER_SECOND) : 0;
}

// ps -axo pid=,ppid=,rss=,time=,comm=
export function parsePsList(stdout) {
  const result = new Map();
  for (const line of String(stdout).split("\n")) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
    if (!match) continue;
    result.set(Number(match[1]), { name: path.basename(match[5].trim()), file: match[5].trim(), ppid: Number(match[2]), ticks: parsePsTime(match[4]), rssKb: Number(match[3]) });
  }
  return result;
}

export async function listProcesses({ run = execFileAsync } = {}) {
  return parsePsList(await out(run, "ps", ["-axo", "pid=,ppid=,rss=,time=,comm="]));
}

const TOP_UNIT_KB = { B: 1 / 1024, K: 1, M: 1024, G: 1024 * 1024, T: 1024 * 1024 * 1024 };

// top -l 1 -stats pid,mem: a summary of the machine, then « 19368  10G » lines, rounded to the unit shown.
export function parseTopMemory(stdout) {
  const lines = String(stdout).split("\n").map((line) => line.match(/^\s*(\d+)[*+-]?\s+(\d+)([BKMGT])[+-]?\s*$/)).filter(Boolean);
  return new Map(lines.map(([, pid, value, unit]) => [Number(pid), Math.round(Number(value) * TOP_UNIT_KB[unit])]));
}

// pid -> physical footprint, Activity Monitor's figure: RSS counts shared pages in every process and misses compressed ones.
// One top (setuid root) covers every account in about 0.25 s; footprint(1) costs 0.1 s per call and reads our own processes only.
export async function processFootprints({ run = execFileAsync } = {}) {
  return parseTopMemory(await out(run, "top", ["-l", "1", "-F", "-R", "-stats", "pid,mem"]));
}

export function parsePsArgs(stdout) {
  return String(stdout).split("\n").map((line) => line.match(/^\s*(\d+)\s+(.+)$/)).filter(Boolean).map((match) => ({ pid: Number(match[1]), args: match[2].trim() }));
}

export async function listCommands({ run = execFileAsync } = {}) {
  return parsePsArgs(await out(run, "ps", ["-axww", "-o", "pid=,args="]));
}

export async function processCommand(pid, { run = execFileAsync } = {}) {
  return (await out(run, "ps", ["-ww", "-o", "args=", "-p", String(pid)])).trim();
}

// Approximation: ps doesn't separate arguments containing spaces.
export async function processArgs(pid, options) {
  const command = await processCommand(pid, options);
  return command ? command.split(/\s+/) : [];
}

// ps -E appends the environment after the command; we keep the KEY=value tokens.
export async function processEnv(pid, { run = execFileAsync } = {}) {
  const text = await out(run, "ps", ["-E", "-ww", "-o", "command=", "-p", String(pid)]);
  return text ? text.trim().split(/\s+/).filter((token) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) : null;
}

const ALL_ENV_MAX_BYTES = 64 * 1024 * 1024;

// pid -> value of one variable. One ps for every process: asking one by one would start hundreds. Throws when it cannot tell.
export async function processesWithEnv(name, { run = execFileAsync } = {}) {
  const pattern = new RegExp(`(?:^|\\s)${name}=(\\S+)`);
  const { stdout } = await run("ps", ["-E", "-axww", "-o", "pid=,command="], { maxBuffer: ALL_ENV_MAX_BYTES });
  const lines = parsePsArgs(stdout);
  return new Map(lines.map(({ pid, args }) => [pid, pattern.exec(args)?.[1]]).filter(([, value]) => value));
}

// lsof -F n: one « n<path> » line per file.
export const parseLsofNames = (stdout) => String(stdout).split("\n").filter((line) => line.startsWith("n")).map((line) => line.slice(1));

export async function processCwd(pid, { run = execFileAsync } = {}) {
  return parseLsofNames(await out(run, "lsof", ["-a", "-n", "-P", "-p", String(pid), "-d", "cwd", "-Fn"]))[0] || null;
}

export async function openFiles(pid, { run = execFileAsync } = {}) {
  return parseLsofNames(await out(run, "lsof", ["-n", "-P", "-p", String(pid), "-Fn"], 8000));
}

export async function childPids(pid, { run = execFileAsync } = {}) {
  return (await out(run, "pgrep", ["-P", String(pid)])).trim().split(/\s+/).filter(Boolean).map(Number);
}

export const processSwapKb = async () => 0;

export async function processStartMs(pid, { run = execFileAsync } = {}) {
  const started = Date.parse((await out(run, "ps", ["-o", "lstart=", "-p", String(pid)])).trim());
  return Number.isFinite(started) ? started : null;
}

// vm_stat: free + inactive + speculative pages ≈ memory reclaimable without swap.
export function parseVmStat(stdout) {
  const text = String(stdout);
  const pageSize = Number(text.match(/page size of (\d+) bytes/)?.[1]) || 4096;
  const pages = (label) => Number(text.match(new RegExp(`^Pages ${label}:\\s+(\\d+)`, "m"))?.[1]) || 0;
  return Math.round(((pages("free") + pages("inactive") + pages("speculative")) * pageSize) / 1024);
}

// sysctl vm.swapusage : « total = 2048.00M  used = 1024.50M  free = 1023.50M  (encrypted) »
export function parseSwapUsage(stdout) {
  const value = (key) => {
    const match = String(stdout).match(new RegExp(`${key} = ([\\d.]+)([KMG])`));
    if (!match) return 0;
    return Math.round(Number(match[1]) * { K: 1, M: 1024, G: 1024 * 1024 }[match[2]]);
  };
  return { swapTotalKb: value("total"), swapFreeKb: value("free") };
}

export async function memoryInfo({ run = execFileAsync } = {}) {
  const [vmStat, swap] = await Promise.all([out(run, "vm_stat", []), out(run, "sysctl", ["-n", "vm.swapusage"])]);
  const totalKb = Math.round(os.totalmem() / 1024);
  const availableKb = vmStat ? parseVmStat(vmStat) : Math.round(os.freemem() / 1024);
  return { totalKb, availableKb: Math.min(availableKb, totalKb), ...parseSwapUsage(swap) };
}

export function cpuTimes(cpus = os.cpus()) {
  let idle = 0; let total = 0;
  for (const { times } of cpus || []) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return total ? { idle, total } : null;
}

export const swappiness = async () => null;

// No oom_score nor per-thread nice on macOS: only the process itself is lowered in priority.
export async function lowerPriority(pid, { nice = 5, getPriority = os.getPriority, setPriority = os.setPriority } = {}) {
  try {
    if (getPriority(pid) < nice) { setPriority(pid, nice); return { reniced: true, oom: false }; }
  } catch { /* process ended or not allowed */ }
  return { reniced: false, oom: false };
}

export async function isProcessRunning(processName, { run = execFileAsync } = {}) {
  return run("pgrep", ["-x", processName], { timeout: 2000 }).then(() => true, () => false);
}

export async function networkInterfaceNames() {
  return Object.keys(os.networkInterfaces());
}

export const isWsl = () => false;
export const openUrlCommand = (url) => ["open", [url]];
// BSD du has no -t threshold: reduced depth to keep the output reasonable.
export const diskScanCommand = (ignored = []) => ["nice", ["-n19", "du", "-x", "-k", "-d", "4", ...ignored.flatMap((name) => ["-I", name]), "/"]];

export const service = launchd;
