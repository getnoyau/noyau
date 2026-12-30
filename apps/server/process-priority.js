// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import platform from "./platform/index.js";
import { lowerPriority as procfsLowerPriority } from "./platform/linux.js";

// Agents ran at the same priority as the Noyau server and the desktop: under load (24 on 8 cores),
// the UI stopped responding. We move them one notch behind (nice 5): they keep all the free CPU,
// but yield as soon as Noyau or the desktop need it. Their higher oom_score_adj also points the
// Linux kernel at an agent tool rather than Noyau itself if memory runs short.
// Without privilege, a priority can only be lowered: the operation is safe to repeat and never raises anything.

export function parseStat(text) {
  const close = text.lastIndexOf(")");
  if (close < 0) return null;
  const fields = text.slice(close + 2).split(" ");
  return { comm: text.slice(text.indexOf("(") + 1, close), ppid: Number(fields[1]) };
}

// Headless renders (SwiftShader: 4 cores for a capture) and heavy jobs under flock: one more notch lower.
const HEAVY_COMMANDS = /^(chrome|chromium|chromium-browse|headless_shell|flock|ffmpeg|llama-server)$/;

// proc: /proc folder (Linux, or the tests' fake /proc); null = platform layer list (ps on macOS).
export async function processTree(proc = platform.procRoot, { implementation = platform } = {}) {
  const children = new Map();
  const names = new Map();
  const add = (pid, comm, ppid) => {
    names.set(pid, comm);
    const list = children.get(ppid) || [];
    list.push(pid);
    children.set(ppid, list);
  };
  if (proc) {
    for (const entry of await fs.readdir(proc).catch(() => [])) {
      if (!/^\d+$/.test(entry)) continue;
      const stat = parseStat(await fs.readFile(path.join(proc, entry, "stat"), "utf8").catch(() => ""));
      if (stat) add(Number(entry), stat.comm, stat.ppid);
    }
  } else {
    for (const [pid, info] of await implementation.listProcesses().catch(() => new Map())) add(pid, info.name, info.ppid);
  }
  children.names = names;
  return children;
}

export function descendants(roots, children) {
  const seen = new Set();
  const stack = [...roots].filter((pid) => Number.isInteger(pid) && pid > 1);
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) || []) stack.push(child);
  }
  return seen;
}

async function demoteProcesses(pids, {
  nice = 5,
  oomScoreAdj = 500,
  proc = platform.procRoot,
  getPriority = os.getPriority,
  setPriority = os.setPriority,
  protect = [process.pid],
  implementation = platform,
} = {}) {
  const protectedPids = new Set(protect);
  let reniced = 0; let oom = 0;
  // Tests' fake /proc: Linux path whatever the system.
  const lower = proc ? procfsLowerPriority : implementation.lowerPriority;
  for (const pid of pids) {
    if (protectedPids.has(pid)) continue;
    const result = await lower(pid, { nice, oomScoreAdj, proc: proc || undefined, getPriority, setPriority });
    if (result.reniced) reniced += 1;
    if (result.oom) oom += 1;
  }
  return { reniced, oom };
}

// roots: pids of the tmux server and agent panes. The tmux server first, so the next agents inherit.
export async function demoteAgents(roots, { heavyNice = 10, ...options } = {}) {
  // Native Windows: no priority to lower, sleep disables itself.
  if (!(options.implementation || platform).capabilities.priority && !options.proc) return { reniced: 0, oom: 0 };
  const children = await processTree(options.proc === undefined ? platform.procRoot : options.proc, options);
  const all = descendants(roots, children);
  const heavy = descendants([...all].filter((pid) => HEAVY_COMMANDS.test(children.names?.get(pid) || "")), children);
  const heavyResult = await demoteProcesses(heavy, { ...options, nice: heavyNice });
  const result = await demoteProcesses([...all].filter((pid) => !heavy.has(pid)), options);
  return { reniced: result.reniced + heavyResult.reniced, oom: result.oom + heavyResult.oom };
}

// The CLI itself and its permanent helpers (Codex binary, status line, MCP servers, environment probes) aren't work.
export const HELPER_COMMAND = /@openai\/codex|claude-statusline|__CLAUDE_CODE_|\bmcp\b|mcp-server|-mcp\b/i;

// Commands still running under the agent (background shell, tester, build): putting it to sleep would kill them.
export async function backgroundCommands(rootPid, { proc = platform.procRoot, tree = null, implementation = platform } = {}) {
  if (!Number.isInteger(rootPid) || rootPid <= 1) return [];
  const children = tree || await processTree(proc, { implementation });
  const found = [];
  for (const pid of descendants([rootPid], children)) {
    if (pid === rootPid) continue;
    const args = proc
      ? (await fs.readFile(path.join(proc, String(pid), "cmdline"), "utf8").catch(() => "")).replaceAll("\0", " ").trim()
      : await implementation.processCommand(pid).catch(() => "");
    if (args && !HELPER_COMMAND.test(args)) found.push({ pid, args });
  }
  return found;
}
