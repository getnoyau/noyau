// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import platform from "./platform/index.js";
import { lowerPriority as procfsLowerPriority } from "./platform/linux.js";

// Les agents tournaient à la même priorité que le serveur Noyau et le bureau : sous charge (24 sur 8 cœurs),
// l'interface ne répondait plus. On les passe un cran derrière (nice 5) : ils gardent tout le processeur libre,
// mais cèdent la main dès que Noyau ou le bureau en ont besoin. Leur oom_score_adj plus haut désigne aussi au
// noyau Linux un outil d'agent plutôt que Noyau lui-même si la mémoire vient à manquer.
// Sans privilège, on ne peut que baisser une priorité : l'opération est sûre à répéter et ne remonte jamais rien.

export function parseStat(text) {
  const close = text.lastIndexOf(")");
  if (close < 0) return null;
  const fields = text.slice(close + 2).split(" ");
  return { comm: text.slice(text.indexOf("(") + 1, close), ppid: Number(fields[1]) };
}

// Rendus headless (SwiftShader : 4 cœurs pour une capture) et jobs lourds sous flock : encore un cran plus bas.
export const HEAVY_COMMANDS = /^(chrome|chromium|chromium-browse|headless_shell|flock|ffmpeg|llama-server)$/;

// proc : dossier /proc (Linux, ou faux /proc des tests) ; null = liste de la couche plateforme (ps sous macOS).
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

export async function demoteProcesses(pids, {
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
  // Faux /proc des tests : chemin Linux quel que soit le système.
  const lower = proc ? procfsLowerPriority : implementation.lowerPriority;
  for (const pid of pids) {
    if (protectedPids.has(pid)) continue;
    const result = await lower(pid, { nice, oomScoreAdj, proc: proc || undefined, getPriority, setPriority });
    if (result.reniced) reniced += 1;
    if (result.oom) oom += 1;
  }
  return { reniced, oom };
}

// roots : pid du serveur tmux et des panneaux d'agents. Le serveur tmux d'abord, pour que les prochains agents héritent.
export async function demoteAgents(roots, { heavyNice = 10, ...options } = {}) {
  // Windows natif : pas de priorité à baisser, la veille se désactive.
  if (!(options.implementation || platform).capabilities.priority && !options.proc) return { reniced: 0, oom: 0 };
  const children = await processTree(options.proc === undefined ? platform.procRoot : options.proc, options);
  const all = descendants(roots, children);
  const heavy = descendants([...all].filter((pid) => HEAVY_COMMANDS.test(children.names?.get(pid) || "")), children);
  const heavyResult = await demoteProcesses(heavy, { ...options, nice: heavyNice });
  const result = await demoteProcesses([...all].filter((pid) => !heavy.has(pid)), options);
  return { reniced: result.reniced + heavyResult.reniced, oom: result.oom + heavyResult.oom };
}

// Le CLI lui-même et ses aides permanentes (binaire Codex, ligne d'état, serveurs MCP, sondes d'environnement) ne sont pas du travail.
const HELPER_COMMAND = /@openai\/codex|claude-statusline|__CLAUDE_CODE_|\bmcp\b|mcp-server|-mcp\b/i;

// Commandes encore lancées sous l'agent (shell en arrière-plan, testeur, build) : le mettre en veille les tuerait.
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
