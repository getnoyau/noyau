// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

const SAFE_ID = /^[\w.-]+$/;
const KEPT = 200;
const file = (dataDir, agentId) => path.join(dataDir, "file-deliveries", `${agentId}.jsonl`);
const parse = (raw) => raw.split("\n").flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });

// Un agent ne cite pas toujours le nom exact de son fichier: le dépôt lui-même fait foi pour la pièce jointe.
export async function recordFileDelivery(dataDir, agentId, delivery) {
  if (!SAFE_ID.test(String(agentId || ""))) return;
  const target = file(dataDir, agentId);
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await fs.appendFile(target, `${JSON.stringify(delivery)}\n`, { mode: 0o600 });
  const entries = parse(await fs.readFile(target, "utf8"));
  if (entries.length > KEPT * 2) await fs.writeFile(target, entries.slice(-KEPT).map((entry) => JSON.stringify(entry)).join("\n") + "\n", { mode: 0o600 });
}

const PUT = /noyau-file\.mjs["']?\s+(?:put|add|upload|push|deposer)\s+((?:"[^"]*"|'[^']*'|[^\s;&|]+)(?:\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+))*)/g;
const unquote = (word) => word.replace(/^(["'])(.*)\1$/, "$2");
const plainName = (name) => String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Dépôts antérieurs au journal ou sans NOYAU_SESSION_ID : les commandes put de l'agent lui-même font foi.
export function deliveriesFromCalls(calls, { projects = {}, defaultProjectId = null } = {}) {
  const resolve = (word) => {
    const wanted = plainName(word);
    return Object.entries(projects).find(([id, project]) => plainName(id) === wanted || plainName(project?.name) === wanted)?.[0] || null;
  };
  const found = [];
  for (const call of calls || []) {
    if (call?.kind !== "command" || ["error", "failed", "interrupted"].includes(call.status) || (call.exitCode && call.exitCode !== 0)) continue;
    for (const match of String(call.command || "").matchAll(PUT)) {
      const args = match[1].match(/"[^"]*"|'[^']*'|\S+/g).map(unquote).filter((word) => !word.startsWith("--"));
      const [source, second, third] = args;
      if (!source) continue;
      let name = path.basename(source);
      let projectId = defaultProjectId;
      if (third !== undefined) { name = second; projectId = resolve(third) || projectId; }
      else if (second !== undefined) { const project = resolve(second); if (project) projectId = project; else name = second; }
      if (!projectId || !name) continue;
      found.push({ projectId, name: path.basename(name), at: call.endedAt || call.at, fromCommand: true });
    }
  }
  return found;
}

export async function readFileDeliveries(dataDir, agentId, { limit = 40, allowProject = () => true, extra = [] } = {}) {
  if (!SAFE_ID.test(String(agentId || ""))) return [];
  const raw = await fs.readFile(file(dataDir, agentId), "utf8").catch(() => "");
  const latest = new Map();
  const recorded = parse(raw);
  const known = new Set(recorded.map((entry) => `${entry.projectId}/${entry.name}`));
  // Le journal prime : une commande déjà journalisée n'ajoute pas un doublon décalé dans le temps.
  const merged = [...extra.filter((entry) => !known.has(`${entry.projectId}/${entry.name}`)), ...recorded].sort((a, b) => (Date.parse(a.at) || a.at || 0) - (Date.parse(b.at) || b.at || 0));
  for (const entry of merged) {
    const key = `${entry.projectId}/${entry.name}`;
    latest.delete(key);
    latest.set(key, entry);
  }
  const recent = [...latest.values()].slice(-limit).filter((entry) => allowProject(entry.projectId));
  const present = await Promise.all(recent.map((entry) => fs.stat(path.join(dataDir, "project-files", path.basename(String(entry.projectId)), path.basename(String(entry.name)))).then(() => true, () => false)));
  return recent.filter((_, index) => present[index]);
}
