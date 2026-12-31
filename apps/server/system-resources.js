// SPDX-License-Identifier: AGPL-3.0-only
import { readDisk } from "./storage-usage.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import platform from "./platform/index.js";
import { isVirtualMachine, memoryConsumers, vmName } from "./system/memory-consumers.js";

const execFileAsync = promisify(execFile);
const CLOCK_TICKS = platform.TICKS_PER_SECOND;
const PAGE_KB = 4;
const SAMPLE_MS = 400;
const DOCKER_TTL_MS = 20_000;
// AI agent CLIs found outside Noyau (started by hand in a terminal).
export const AGENT_BINARY = /^(claude|codex|agy|antigravity|gemini)$/;

export async function processTable() {
  return readProcesses();
}

export function descendants(table, rootPids) {
  const children = new Map();
  for (const [pid, proc] of table) {
    const list = children.get(proc.ppid) || [];
    list.push(pid);
    children.set(proc.ppid, list);
  }
  const result = new Set();
  const stack = [...rootPids].filter((pid) => table.has(pid));
  while (stack.length) {
    const pid = stack.pop();
    if (result.has(pid)) continue;
    result.add(pid);
    stack.push(...(children.get(pid) || []));
  }
  return result;
}

// A process detached from tmux (reparented to systemd) keeps the variable Noyau set in the pane.
// Without /proc (macOS), reading the environment costs one ps per process: attaching detached processes is disabled.
async function sessionIdFromEnv(pid) {
  if (!platform.capabilities.procfs) return null;
  try {
    const environ = await fs.readFile(`/proc/${pid}/environ`, "utf8");
    return environ.match(/(?:^|\0)NOYAU_SESSION_ID=([^\0]+)/)?.[1] || null;
  } catch {
    return null;
  }
}

// Browser or graphical app opened from an agent: often the user's own window, so it is left alone.
const GUI_APP = /^(firefox|chrome|chromium|chromium-browse|google-chrome|brave|msedge|opera|thunderbird|code|electron|slack|discord)$/i;

export async function isGuiApp(table, pid) {
  const name = table.get(pid)?.name || "";
  const command = await readCmdline(pid);
  if (/--headless|headless_shell/.test(command) || /headless/i.test(name)) return false;
  return GUI_APP.test(name) || /\/(firefox|chrome|chromium|brave|google-chrome)(\/|$)/i.test(command.split(" ")[0] || "");
}

// Groups a session's detached processes by root (the topmost carrier of NOYAU_SESSION_ID).
export function detachedRoots(table, owned) {
  return [...owned.keys()].filter((pid) => owned.get(table.get(pid)?.ppid) !== owned.get(pid));
}

export async function sessionProcesses(table, sessionId, panePids = []) {
  const own = descendants(table, panePids);
  const orphans = [...table.keys()].filter((pid) => !own.has(pid));
  const owners = await Promise.all(orphans.map((pid) => sessionIdFromEnv(pid)));
  const owned = new Map(orphans.filter((_, index) => owners[index] === sessionId).map((pid) => [pid, sessionId]));
  const kill = new Set(own);
  const spared = [];
  for (const root of detachedRoots(table, owned)) {
    const group = [...descendants(table, [root])].filter((pid) => !own.has(pid));
    if (await isGuiApp(table, root)) spared.push(table.get(root)?.name || String(root));
    else group.forEach((pid) => kill.add(pid));
  }
  return { kill, spared };
}

export function ancestors(table, pid) {
  const result = new Set();
  let current = pid;
  for (let depth = 0; depth < 64 && current > 0 && !result.has(current); depth += 1) {
    result.add(current);
    current = table.get(current)?.ppid;
  }
  return result;
}

export function parseMeminfo(text) {
  const values = {};
  for (const line of String(text).split("\n")) {
    const match = line.match(/^(\w+):\s+(\d+)/);
    if (match) values[match[1]] = Number(match[2]);
  }
  const totalKb = values.MemTotal || 0;
  const availableKb = values.MemAvailable ?? values.MemFree ?? 0;
  const swapTotalKb = values.SwapTotal || 0;
  const swapUsedKb = Math.max(0, swapTotalKb - (values.SwapFree || 0));
  return {
    totalMb: Math.round(totalKb / 1024),
    usedMb: Math.round((totalKb - availableKb) / 1024),
    availableMb: Math.round(availableKb / 1024),
    cachedMb: Math.round(((values.Cached || 0) + (values.Buffers || 0)) / 1024),
    percent: totalKb ? Math.round(((totalKb - availableKb) / totalKb) * 100) : 0,
    swapTotalMb: Math.round(swapTotalKb / 1024),
    swapUsedMb: Math.round(swapUsedKb / 1024),
    swapPercent: swapTotalKb ? Math.round((swapUsedKb / swapTotalKb) * 100) : 0,
  };
}

// Same shape as parseMeminfo, from the platform layer (systems without /proc/meminfo).
function memorySummary(info) {
  const totalKb = info?.totalKb || 0;
  const availableKb = info?.availableKb || 0;
  const swapTotalKb = info?.swapTotalKb || 0;
  const swapUsedKb = Math.max(0, swapTotalKb - (info?.swapFreeKb || 0));
  return {
    totalMb: Math.round(totalKb / 1024),
    usedMb: Math.round((totalKb - availableKb) / 1024),
    availableMb: Math.round(availableKb / 1024),
    cachedMb: 0,
    percent: totalKb ? Math.round(((totalKb - availableKb) / totalKb) * 100) : 0,
    swapTotalMb: Math.round(swapTotalKb / 1024),
    swapUsedMb: Math.round(swapUsedKb / 1024),
    swapPercent: swapTotalKb ? Math.round((swapUsedKb / swapTotalKb) * 100) : 0,
  };
}

function parseCpuLine(text) {
  const line = String(text).split("\n").find((l) => l.startsWith("cpu "));
  if (!line) return null;
  const parts = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = (parts[3] || 0) + (parts[4] || 0);
  return { idle, total: parts.reduce((a, b) => a + b, 0) };
}

// /proc/<pid>/stat: the name may contain spaces, so parsing starts from the last parenthesis.
export function parseProcStat(text) {
  const close = text.lastIndexOf(")");
  if (close < 0) return null;
  const name = text.slice(text.indexOf("(") + 1, close);
  const fields = text.slice(close + 2).split(" ");
  return {
    name,
    ppid: Number(fields[1]),
    ticks: Number(fields[11]) + Number(fields[12]),
    rssKb: Number(fields[21]) * PAGE_KB,
  };
}

async function readProcesses() {
  if (!platform.capabilities.procfs) return platform.listProcesses().catch(() => new Map());
  const entries = await fs.readdir("/proc").catch(() => []);
  const result = new Map();
  await Promise.all(entries.filter((e) => /^\d+$/.test(e)).map(async (pid) => {
    try {
      const stat = parseProcStat(await fs.readFile(`/proc/${pid}/stat`, "utf8"));
      if (stat) result.set(Number(pid), stat);
    } catch {}
  }));
  return result;
}

// The memory a process really takes. Where the system counts it apart from RSS (macOS), that figure replaces RSS.
export async function withFootprints(table, implementation = platform) {
  const footprints = await implementation.processFootprints?.().catch(() => null);
  if (!footprints?.size) return table;
  return new Map([...table].map(([pid, proc]) => [pid, { ...proc, rssKb: footprints.get(pid) ?? proc.rssKb }]));
}

// VmSwap: what the kernel moved out of RAM for this process; this is what inflates swap.
async function readSwapKb(pid) {
  if (!platform.capabilities.procfs) return 0;
  try {
    const match = (await fs.readFile(`/proc/${pid}/status`, "utf8")).match(/^VmSwap:\s+(\d+)/m);
    return match ? Number(match[1]) : 0;
  } catch {
    return 0;
  }
}

async function readCmdline(pid) {
  if (!platform.capabilities.procfs) return platform.processCommand(pid).catch(() => "");
  try {
    return (await fs.readFile(`/proc/${pid}/cmdline`, "utf8")).replace(/\0+/g, " ").trim();
  } catch {
    return "";
  }
}

// The program behind a process, whatever name it gave itself; unreadable for other accounts. macOS gives it with the list.
async function readProgramFile(pid, proc) {
  if (!platform.capabilities.procfs) return proc.file || null;
  return fs.readlink(`/proc/${pid}/exe`).then((file) => file.replace(/ \(deleted\)$/, ""), () => null);
}

async function readNumber(file) {
  try {
    const value = Number((await fs.readFile(file, "utf8")).trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

async function gpuNames() {
  try {
    const { stdout } = await execFileAsync("lspci", ["-mm"], { timeout: 2000 });
    const names = new Map();
    for (const line of stdout.split("\n")) {
      const match = line.match(/^(\S+) "(VGA compatible controller|3D controller|Display controller)" "([^"]*)" "([^"]*)"/);
      if (match) names.set(match[1], match[4].replace(/^.*\[(.+)\].*$/, "$1"));
    }
    return names;
  } catch {
    return new Map();
  }
}

export class SystemResourcesService {
  constructor({ drmDir = "/sys/class/drm", listPanes = async () => [], dockerStats = null, memoryHistory = null } = {}) {
    this.drmDir = drmDir;
    this.listPanes = listPanes;
    this.dockerStats = dockerStats || defaultDockerStats;
    this.memoryHistory = memoryHistory;
    this.vmNames = new Map();
    this.gpuNameCache = null;
    this.docker = { at: 0, value: [], pending: null };
  }

  async gpuCards() {
    const entries = await fs.readdir(this.drmDir).catch(() => []);
    const cards = [];
    for (const entry of entries.filter((e) => /^card\d+$/.test(e))) {
      const dir = path.join(this.drmDir, entry);
      const uevent = await fs.readFile(path.join(dir, "device/uevent"), "utf8").catch(() => "");
      const slot = uevent.match(/PCI_SLOT_NAME=(?:0000:)?(\S+)/)?.[1] || null;
      const driver = uevent.match(/DRIVER=(\S+)/)?.[1] || null;
      cards.push({ id: entry, dir, slot, driver });
    }
    return cards;
  }

  async gpuSample(cards) {
    return Promise.all(cards.map(async (card) => ({
      rc6: await readNumber(path.join(card.dir, "gt/gt0/rc6_residency_ms")),
      busy: await readNumber(path.join(card.dir, "device/gpu_busy_percent")),
      cur: (await readNumber(path.join(card.dir, "gt_act_freq_mhz"))) ?? (await readNumber(path.join(card.dir, "gt_cur_freq_mhz"))),
      max: (await readNumber(path.join(card.dir, "gt_RP0_freq_mhz"))) ?? (await readNumber(path.join(card.dir, "gt_max_freq_mhz"))),
    })));
  }

  async nvidia() {
    try {
      const { stdout } = await execFileAsync("nvidia-smi", ["--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"], { timeout: 2000 });
      return stdout.trim().split("\n").filter(Boolean).map((line, index) => {
        const [name, util, used, total] = line.split(",").map((s) => s.trim());
        return { id: `nvidia${index}`, name, busyPercent: Number(util), memoryUsedMb: Number(used), memoryTotalMb: Number(total) };
      });
    } catch {
      return [];
    }
  }

  dockerSnapshot() {
    const now = Date.now();
    if (now - this.docker.at > DOCKER_TTL_MS && !this.docker.pending) {
      // docker stats takes ~2 s: serve the previous value and refresh in the background.
      this.docker.pending = this.dockerStats()
        .then((value) => { this.docker.value = value; })
        .catch(() => {})
        .finally(() => { this.docker.at = Date.now(); this.docker.pending = null; });
    }
    return this.docker.value;
  }

  // /proc/stat on Linux; elsewhere, os.cpus() cumulative times turned into an equivalent "cpu" line.
  async cpuSample() {
    if (platform.capabilities.procfs) return parseCpuLine(await fs.readFile("/proc/stat", "utf8").catch(() => ""));
    return platform.cpuTimes();
  }

  async memorySample() {
    if (platform.capabilities.procfs) return parseMeminfo(await fs.readFile("/proc/meminfo", "utf8").catch(() => ""));
    return memorySummary(await platform.memoryInfo().catch(() => null));
  }

  // Applications using the most memory. A virtual machine's name costs one lsof on a Mac: read once in its lifetime.
  async consumers(processes, table) {
    const files = await Promise.all(processes.map((proc) => readProgramFile(proc.pid, table.get(proc.pid))));
    const largest = memoryConsumers(processes.map((proc, index) => ({ ...proc, file: files[index] })), { noyauPids: descendants(table, [process.pid]) });
    for (const pid of this.vmNames.keys()) if (!table.has(pid)) this.vmNames.delete(pid);
    return Promise.all(largest.map(async ({ pid, ...entry }) => (entry.kind === "vm" ? { ...entry, name: await this.vmNameOf(pid) } : entry)));
  }

  async vmNameOf(pid) {
    if (!this.vmNames.has(pid)) {
      const [command, files] = await Promise.all([readCmdline(pid), platform.openFiles(pid).catch(() => [])]);
      const name = vmName({ command, files });
      if (!name) return null;
      this.vmNames.set(pid, name);
    }
    return this.vmNames.get(pid);
  }

  async read({ sessions = [] } = {}) {
    const [cpuA, procsA, cards] = await Promise.all([
      this.cpuSample(),
      readProcesses(),
      this.gpuCards(),
    ]);
    const gpuA = await this.gpuSample(cards);
    const startedAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, SAMPLE_MS));
    const [cpuB, procsB, memory, panes, nvidia] = await Promise.all([
      this.cpuSample(),
      readProcesses().then((table) => withFootprints(table)),
      this.memorySample(),
      this.listPanes().catch(() => []),
      this.nvidia(),
    ]);
    const gpuB = await this.gpuSample(cards);
    const elapsedMs = Date.now() - startedAt;

    const cpuPercent = cpuA && cpuB && cpuB.total > cpuA.total
      ? Math.round((1 - (cpuB.idle - cpuA.idle) / (cpuB.total - cpuA.total)) * 100)
      : 0;
    const cores = os.cpus()?.length || 1;

    if (!this.gpuNameCache) this.gpuNameCache = await gpuNames();
    const gpus = cards.map((card, index) => {
      const a = gpuA[index];
      const b = gpuB[index];
      let busyPercent = null;
      if (b.busy !== null) busyPercent = b.busy;
      else if (a.rc6 !== null && b.rc6 !== null && elapsedMs > 0) {
        busyPercent = Math.max(0, Math.min(100, Math.round((1 - (b.rc6 - a.rc6) / elapsedMs) * 100)));
      }
      return {
        id: card.id,
        name: this.gpuNameCache.get(card.slot) || card.driver || card.id,
        driver: card.driver,
        busyPercent,
        freqMhz: b.cur,
        maxFreqMhz: b.max,
      };
    }).concat(nvidia);

    // Process tree: each process is attached to the Noyau agent it descends from.
    const paneOwner = new Map(panes.map((pane) => [pane.pid, pane.sessionId]));
    const sessionMeta = new Map(sessions.map((s) => [s.id, s]));
    const sessionName = new Map(sessions.map((s) => [s.id, s.name]));
    const ownerOf = (pid) => {
      let current = pid;
      for (let depth = 0; depth < 40 && current > 1; depth += 1) {
        if (paneOwner.has(current)) return paneOwner.get(current);
        current = procsB.get(current)?.ppid;
        if (!current) return null;
      }
      return null;
    };

    // Catches the pane's detached processes through their NOYAU_SESSION_ID.
    const knownSessions = new Set(panes.map((pane) => pane.sessionId));
    const unowned = [...procsB.keys()].filter((pid) => !ownerOf(pid));
    const envOwners = await Promise.all(unowned.map((pid) => sessionIdFromEnv(pid)));
    const detachedOwner = new Map();
    unowned.forEach((pid, index) => { if (envOwners[index] && knownSessions.has(envOwners[index])) detachedOwner.set(pid, envOwners[index]); });
    // Detached root of each process: used to group "firefox", "node"… under the agent.
    const detachedRootOf = new Map();
    for (const root of detachedRoots(procsB, detachedOwner)) {
      for (const pid of descendants(procsB, [root])) if (detachedOwner.has(pid)) detachedRootOf.set(pid, root);
    }
    const guiRoots = new Set();
    for (const root of new Set(detachedRootOf.values())) if (await isGuiApp(procsB, root)) guiRoots.add(root);

    const totalTicks = (elapsedMs / 1000) * CLOCK_TICKS;
    const processes = [];
    for (const [pid, b] of procsB) {
      const a = procsA.get(pid);
      const cpu = a && totalTicks > 0 ? ((b.ticks - a.ticks) / totalTicks) * 100 : 0;
      processes.push({ pid, ppid: b.ppid, name: b.name, cpuPercent: Math.max(0, Math.round(cpu * 10) / 10), rssMb: Math.round(b.rssKb / 1024) });
    }

    const agentsUsage = new Map();
    for (const proc of processes) {
      const direct = ownerOf(proc.pid);
      const owner = direct || detachedOwner.get(proc.pid) || null;
      if (!owner) continue;
      proc.agentId = owner;
      const meta = sessionMeta.get(owner) || {};
      const entry = agentsUsage.get(owner) || {
        id: owner,
        kind: "session",
        name: meta.name || owner,
        projectName: meta.projectName || null,
        assistant: meta.assistant || null,
        killable: Boolean(meta.killable),
        cpuPercent: 0,
        rssMb: 0,
        processes: 0,
        detachedMb: 0,
        detachedApps: {},
      };
      if (direct) {
        // The usage shown is the agent's own; what it launched separately is detailed beside it.
        entry.cpuPercent += proc.cpuPercent;
        entry.rssMb += proc.rssMb;
        entry.processes += 1;
      } else {
        const root = detachedRootOf.get(proc.pid) || proc.pid;
        const key = `${procsB.get(root)?.name || "?"}:${root}`;
        const app = entry.detachedApps[key] || { name: procsB.get(root)?.name || "?", pid: root, rssMb: 0, processes: 0, gui: guiRoots.has(root) };
        app.rssMb += proc.rssMb;
        app.processes += 1;
        entry.detachedApps[key] = app;
        entry.detachedMb += proc.rssMb;
      }
      agentsUsage.set(owner, entry);
    }

    // Only macOS hides a virtual machine behind a system name, and only there does the list give the program's file.
    const machineOf = async (pid) => {
      const { name, file } = procsB.get(pid);
      return file && isVirtualMachine({ name, file }) ? { kind: "vm", vmName: await this.vmNameOf(pid) } : null;
    };
    const pick = async (list) => Promise.all(list.map(async (p) => ({
      ...p,
      ...await machineOf(p.pid),
      agentName: p.agentId ? sessionName.get(p.agentId) || p.agentId : null,
      command: (await readCmdline(p.pid)).slice(0, 160) || p.name,
    })));
    const consumers = await this.consumers(processes, procsB);
    const topCpu = await pick([...processes].sort((a, b) => b.cpuPercent - a.cpuPercent).slice(0, 8));
    const topMemory = await pick([...processes].sort((a, b) => b.rssMb - a.rssMb).slice(0, 8));
    const swapKb = await Promise.all(processes.map((p) => readSwapKb(p.pid)));
    processes.forEach((p, index) => { p.swapMb = Math.round(swapKb[index] / 1024); });
    const topSwap = await pick(processes.filter((p) => p.swapMb >= 20).sort((a, b) => b.swapMb - a.swapMb).slice(0, 10));
    const swappiness = platform.capabilities.swappiness ? await readNumber("/proc/sys/vm/swappiness") : null;
    // AI sessions started outside Noyau: climb to the topmost CLI process and sum its subtree.
    const byPid = new Map(processes.map((p) => [p.pid, p]));
    const externalRoots = new Set();
    for (const proc of processes) {
      if (proc.agentId || !AGENT_BINARY.test(proc.name)) continue;
      let root = proc.pid;
      let parent = procsB.get(root)?.ppid;
      while (parent && byPid.get(parent) && !byPid.get(parent).agentId && AGENT_BINARY.test(byPid.get(parent).name)) {
        root = parent;
        parent = procsB.get(root)?.ppid;
      }
      externalRoots.add(root);
    }
    const external = [];
    for (const root of externalRoots) {
      const tree = descendants(procsB, [root]);
      let cpuPercent = 0;
      let rssMb = 0;
      for (const pid of tree) {
        cpuPercent += byPid.get(pid)?.cpuPercent || 0;
        rssMb += byPid.get(pid)?.rssMb || 0;
      }
      const command = (await readCmdline(root)).slice(0, 160);
      const cwd = await platform.processCwd(root).catch(() => null);
      external.push({
        id: `pid:${root}`,
        pid: root,
        kind: "external",
        name: `${procsB.get(root)?.name || "agent"} (hors Noyau)`,
        projectName: cwd ? path.basename(cwd) : null,
        assistant: procsB.get(root)?.name || null,
        command,
        killable: true,
        cpuPercent,
        rssMb,
        processes: tree.size,
      });
    }

    const agents = [...agentsUsage.values(), ...external]
      .map((a) => ({
        ...a,
        cpuPercent: Math.round(a.cpuPercent * 10) / 10,
        detachedApps: Object.values(a.detachedApps || {}).sort((x, y) => y.rssMb - x.rssMb),
      }))
      .sort((a, b) => b.rssMb - a.rssMb);

    const docker = this.dockerSnapshot();
    const disk = await readDisk().catch(() => null);
    const loadAvg = os.loadavg().map((v) => Math.round(v * 100) / 100);
    return {
      cpu: { model: os.cpus()?.[0]?.model || "CPU", cores, percent: cpuPercent, loadAvg },
      memory: { ...memory, swappiness },
      gpus,
      topCpu,
      topMemory,
      consumers,
      memoryHistory: this.memoryHistory?.list() || null,
      topSwap,
      agents,
      docker,
      processCount: processes.length,
      disk,
      hints: resourceHints({ cpuPercent, cores, loadAvg, memory, gpus, agents, docker, topCpu, disk }),
      timestamp: Date.now(),
    };
  }
}

async function defaultDockerStats() {
  const { stdout } = await execFileAsync("docker", ["stats", "--no-stream", "--format", "{{json .}}"], { timeout: 8000 });
  return stdout.trim().split("\n").filter(Boolean).map((line) => {
    const row = JSON.parse(line);
    const memMb = parseDockerSize(String(row.MemUsage || "").split("/")[0]);
    return { name: row.Name, cpuPercent: Number.parseFloat(row.CPUPerc) || 0, memoryMb: memMb };
  }).sort((a, b) => b.memoryMb - a.memoryMb);
}

export function parseDockerSize(value) {
  const match = String(value).trim().match(/^([\d.]+)\s*([KMGT]?i?B)$/i);
  if (!match) return 0;
  const n = Number(match[1]);
  const unit = match[2].toUpperCase();
  const factor = unit.startsWith("G") ? 1024 : unit.startsWith("T") ? 1024 * 1024 : unit.startsWith("K") ? 1 / 1024 : unit === "B" ? 1 / (1024 * 1024) : 1;
  return Math.round(n * factor);
}

export function resourceHints({ cpuPercent, cores, loadAvg, memory, gpus, agents, docker, topCpu, disk = null }) {
  const hints = [];
  if (disk?.percent >= 80) {
    const availableGb = Math.round(disk.availableKb / 1048576);
    hints.push({ level: disk.percent >= 90 ? "high" : "medium", key: "disk", vars: { percent: disk.percent, availableGb }, text: `Disk at ${disk.percent}% (${availableGb} GB free)` });
  }
  if (memory.percent >= 85) hints.push({ level: "high", key: "ram_high", vars: { percent: memory.percent, availableMb: memory.availableMb }, text: `RAM at ${memory.percent}% (${memory.availableMb} MB available)` });
  else if (memory.percent >= 70) hints.push({ level: "medium", key: "ram_medium", vars: { percent: memory.percent }, text: `RAM at ${memory.percent}%` });
  if (memory.swapUsedMb >= 1024 || memory.swapPercent >= 50) hints.push({ level: memory.swapPercent >= 75 ? "high" : "medium", key: "swap", vars: { usedMb: memory.swapUsedMb }, text: `Swap used: ${memory.swapUsedMb} MB` });
  if (loadAvg[1] > cores) hints.push({ level: "high", key: "load", vars: { load: loadAvg[1], cores }, text: `5 min load ${loadAvg[1]} > ${cores} cores` });
  else if (cpuPercent >= 80) hints.push({ level: "medium", key: "cpu", vars: { percent: cpuPercent }, text: `CPU at ${cpuPercent}%` });
  const hog = topCpu.find((p) => p.cpuPercent >= 90);
  if (hog) hints.push({ level: "medium", key: "hog", vars: { prefix: hog.agentName ? `${hog.agentName} · ` : "", name: hog.name, percent: Math.round(hog.cpuPercent) }, text: `${hog.agentName ? `${hog.agentName} · ` : ""}${hog.name} uses ${Math.round(hog.cpuPercent)}% of a core` });
  const heavyAgents = agents.filter((a) => a.rssMb >= 1500);
  if (heavyAgents.length) hints.push({ level: "low", key: "heavy_agents", vars: { count: heavyAgents.length }, text: `${heavyAgents.length} agent${heavyAgents.length > 1 ? "s" : ""} > 1.5 GB RAM` });
  const busyGpu = gpus.find((g) => g.busyPercent >= 80);
  if (busyGpu) hints.push({ level: "low", key: "gpu", vars: { name: busyGpu.name, percent: busyGpu.busyPercent }, text: `${busyGpu.name} at ${busyGpu.busyPercent}%` });
  const dockerMb = docker.reduce((total, c) => total + c.memoryMb, 0);
  if (dockerMb >= 2048) hints.push({ level: "low", key: "docker", vars: { gb: (dockerMb / 1024).toFixed(1), count: docker.length }, text: `Docker: ${(dockerMb / 1024).toFixed(1)} GB across ${docker.length} containers` });
  return hints;
}

export function swapPrompt(snapshot) {
  const mb = (v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`);
  const { memory } = snapshot;
  return [
    "Mission: optimize swap usage on this machine (the Noyau host) without breaking anything. Go straight to the diagnosis, without basic explanations of swap.",
    "",
    "STRICT RULES:",
    "- Respond in the user's language.",
    "- Do NOT stop, kill or restart ANY process, agent, container or service without my explicit confirmation in this chat.",
    "- No sudo: give me the exact command to run myself (prefix `! ` in the terminal) and why.",
    "- Never touch the Noyau server (port 4242/4243) or your own process.",
    "",
    `STATE: RAM ${mb(memory.usedMb)} / ${mb(memory.totalMb)} (${memory.percent}%) · available ${mb(memory.availableMb)} · swap ${mb(memory.swapUsedMb)} / ${mb(memory.swapTotalMb)} (${memory.swapPercent}%) · swappiness ${memory.swappiness ?? "?"}`,
    "",
    "Most swapped processes (VmSwap):",
    ...(snapshot.topSwap || []).map((p) => `- ${mb(p.swapMb)} swap · ${mb(p.rssMb)} RAM · pid ${p.pid} ${p.agentName ? `[agent ${p.agentName}] ` : ""}${p.command}`),
    "",
    "TO DO:",
    "1. Check with /proc/swaps and vmstat 1 5 (si/so): active or dormant swap.",
    "2. Table: process · swap · active or dormant · proposed action (restart a forgotten dev server, close a tab, nothing) · gain · risk.",
    "3. Possible system settings (swappiness, zram, swapfile size) with the exact sudo command for me, benefits and risks.",
    "4. Ask me what to apply.",
  ].join("\n");
}

export function optimizationPrompt(snapshot) {
  const mb = (v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`);
  const lines = [
    "Mission: analyze CPU / GPU / RAM usage on this machine (the Noyau host), then propose and apply SAFE optimizations.",
    "",
    "STRICT RULES:",
    "- Respond in the user's language.",
    "- Do NOT stop, kill or restart ANY process, Noyau agent, tmux session, Docker container or systemd service without my explicit confirmation in this chat.",
    "- Forbidden without confirmation: kill/pkill/killall, systemctl stop/restart/disable, docker stop/rm/pause/restart, tmux kill-*, noyau-agent stop, deleting files, changing system configuration.",
    "- Allowed without confirmation: reading and diagnostics (ps, top -b, free, /proc, journalctl, docker stats, du), and reversible harmless settings (e.g. renice of a non-critical process): announce them.",
    "- First present a table: item · usage · likely cause · proposed action · estimated gain · risk. Then ask me which actions to apply.",
    "- Never touch your own process or the Noyau server (port 4242/4243).",
    "",
    `SNAPSHOT (${new Date(snapshot.timestamp).toISOString()}):`,
    `- CPU ${snapshot.cpu.model} · ${snapshot.cpu.cores} threads · ${snapshot.cpu.percent}% · load ${snapshot.cpu.loadAvg.join(" / ")}`,
    `- RAM ${mb(snapshot.memory.usedMb)} / ${mb(snapshot.memory.totalMb)} (${snapshot.memory.percent}%) · available ${mb(snapshot.memory.availableMb)} · swap ${mb(snapshot.memory.swapUsedMb)} / ${mb(snapshot.memory.swapTotalMb)}`,
    ...snapshot.gpus.map((g) => `- GPU ${g.name}: ${g.busyPercent ?? "?"}%${g.freqMhz ? ` · ${g.freqMhz}/${g.maxFreqMhz} MHz` : ""}`),
  ];
  if (snapshot.hints.length) lines.push("", "Alerts: " + snapshot.hints.map((h) => h.text).join(" ; "));
  lines.push("", "Top CPU:", ...snapshot.topCpu.slice(0, 6).map((p) => `- ${p.cpuPercent}% · ${mb(p.rssMb)} · pid ${p.pid} ${p.agentName ? `[agent ${p.agentName}] ` : ""}${p.command}`));
  if (snapshot.topSwap?.length) lines.push("", "Top swap:", ...snapshot.topSwap.slice(0, 6).map((p) => `- ${mb(p.swapMb)} swap · ${mb(p.rssMb)} RAM · pid ${p.pid} ${p.command}`));
  lines.push("", "Top RAM:", ...snapshot.topMemory.slice(0, 6).map((p) => `- ${mb(p.rssMb)} · ${p.cpuPercent}% · pid ${p.pid} ${p.agentName ? `[agent ${p.agentName}] ` : ""}${p.command}`));
  if (snapshot.agents.length) lines.push("", "Noyau agents (sum of their processes):", ...snapshot.agents.slice(0, 12).map((a) => `- ${a.name}${a.projectName ? ` [${a.projectName}]` : ""}: ${mb(a.rssMb)} · ${a.cpuPercent}% CPU · ${a.processes} proc.${a.detachedApps?.length ? ` · launched separately: ${a.detachedApps.map((d) => `${d.name} ${mb(d.rssMb)}${d.gui ? " (graphical app, do not close)" : ""}`).join(", ")}` : ""}`));
  if (snapshot.docker.length) lines.push("", "Docker:", ...snapshot.docker.map((c) => `- ${c.name}: ${mb(c.memoryMb)} · ${c.cpuPercent}% CPU`));
  lines.push("", "Start by confirming the snapshot with your own measurements, then propose.");
  return lines.join("\n");
}
