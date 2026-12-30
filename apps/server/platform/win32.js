// SPDX-License-Identifier: AGPL-3.0-only
// Native Windows: Noyau installs in WSL2 (scripts/install.ps1), which is a Linux.
// Here only the minimum runs; the rest disables itself (empty list, null) instead of crashing.
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const name = "win32";
export const TICKS_PER_SECOND = 100;
export const procRoot = null;
export const capabilities = { processes: false, processEnv: false, openFiles: false, procfs: false, priority: false, threadPriority: false, oomScore: false, swappiness: false, systemd: false, service: null };

export const listProcesses = async () => new Map();
export const listCommands = async () => [];
export const processCommand = async () => "";
export const processArgs = async () => [];
export const processEnv = async () => null;
export const processesWithEnv = async () => new Map();
export const processCwd = async () => null;
export const childPids = async () => [];
export const openFiles = async () => [];
export const processSwapKb = async () => 0;
export const processStartMs = async () => null;

export async function memoryInfo() {
  return { totalKb: Math.round(os.totalmem() / 1024), availableKb: Math.round(os.freemem() / 1024), swapTotalKb: 0, swapFreeKb: 0 };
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
export const lowerPriority = async () => ({ reniced: false, oom: false });

export async function isProcessRunning(processName, { run = execFileAsync } = {}) {
  const { stdout } = await run("tasklist", ["/FI", `IMAGENAME eq ${processName}.exe`, "/NH"], { timeout: 4000 }).catch(() => ({ stdout: "" }));
  return String(stdout).toLowerCase().includes(`${processName.toLowerCase()}.exe`);
}

export const networkInterfaceNames = async () => Object.keys(os.networkInterfaces());
export const isWsl = () => false;
export const openUrlCommand = (url) => ["cmd", ["/c", "start", "", url.replace(/&/g, "^&")]];
export const diskScanCommand = () => null;

const unsupported = async () => { throw new Error("Sous Windows, Noyau tourne dans WSL2 : lance scripts/install.ps1, qui installe le service dans Ubuntu."); };
export const service = { kind: null, unitPath: () => null, render: () => "", install: unsupported, uninstall: unsupported, status: async () => ({ kind: null, installed: false, active: false, state: "WSL2 required" }), restartCommand: () => null };
