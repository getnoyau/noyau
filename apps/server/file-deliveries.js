// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { depositPrecedes, timeOf } from "../../packages/shared/file-delivery-time.js";

const SAFE_ID = /^[\w.-]+$/;
const KEPT = 200;
// The journal line is written after the copy, and a command's time may be its start: this close, the file is the agent's own deposit.
const OWN_DEPOSIT_SLACK_MS = 60_000;
const file = (dataDir, agentId) => path.join(dataDir, "file-deliveries", `${agentId}.jsonl`);
const parse = (raw) => raw.split("\n").flatMap((line) => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });

// An agent does not always quote its file's exact name: the deposit itself is authoritative for the attachment.
export async function recordFileDelivery(dataDir, agentId, delivery) {
  if (!SAFE_ID.test(String(agentId || ""))) return;
  const target = file(dataDir, agentId);
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await fs.appendFile(target, `${JSON.stringify(delivery)}\n`, { mode: 0o600 });
  const entries = parse(await fs.readFile(target, "utf8"));
  if (entries.length > KEPT * 2) await fs.writeFile(target, entries.slice(-KEPT).map((entry) => JSON.stringify(entry)).join("\n") + "\n", { mode: 0o600 });
}

// The agent whose recorded deposit of this file is the latest, or null when no agent recorded one.
// Sharing another agent's file again unchanged does not take it over: its author can still update it.
export async function lastDepositor(dataDir, { projectId, name }) {
  const dir = path.join(dataDir, "file-deliveries");
  const journals = (await fs.readdir(dir).catch(() => [])).filter((entry) => entry.endsWith(".jsonl"));
  const latest = await Promise.all(journals.map(async (journal) => {
    const entry = parse(await fs.readFile(path.join(dir, journal), "utf8").catch(() => "")).findLast((item) => item.projectId === projectId && item.name === name && !item.reshared);
    return entry && { agentId: journal.slice(0, -".jsonl".length), at: timeOf(entry.at) };
  }));
  return latest.filter(Boolean).sort((a, b) => b.at - a.at)[0]?.agentId || null;
}

const PUT = /noyau-file\.mjs["']?\s+(?:put|add|upload|push|deposer)\s+((?:"[^"]*"|'[^']*'|[^\s;&|]+)(?:\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+))*)/g;
const unquote = (word) => word.replace(/^(["'])(.*)\1$/, "$2");
const plainName = (name) => String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Deposits predating the journal or without NOYAU_SESSION_ID: the agent's own put commands are authoritative.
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
  // A deposit renamed because its name was taken: the command names the other file, not the agent's.
  const known = new Set(recorded.flatMap((entry) => [entry.name, entry.wanted].filter(Boolean).map((name) => `${entry.projectId}/${name}`)));
  // The journal wins: an already journaled command does not add a time-shifted duplicate.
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

// Exact name only: "report.pdf" is not named by "final-report.pdf" nor "report.pdf.zip".
function namesFile(text, name) {
  for (let index = text.indexOf(name); index >= 0; index = text.indexOf(name, index + 1)) {
    const before = text.slice(Math.max(0, index - 2), index);
    const after = text.slice(index + name.length, index + name.length + 3);
    if (!/[\p{L}\p{N}_.-]$/u.test(before) && !/^(?:[\p{L}\p{N}_-]|\.[\p{L}\p{N}])/u.test(after)) return true;
  }
  return false;
}

// Final answers with the founder message each one answers. Another agent's message does not open a new window:
// it usually arrives right after the files it announces.
function answersSinceFounder(messages) {
  let since = timeOf(messages[0]?.at);
  const answers = [];
  for (const message of messages) {
    if (message.direction === "in" && !["agent", "incident"].includes(message.kind)) since = timeOf(message.at);
    else if (message.direction === "out" && message.final !== false && message.at) answers.push({ at: message.at, text: String(message.text || ""), since });
  }
  return answers;
}

// Files another agent deposited that a reply passes on by name. Files deposited before the founder's message are only mentioned.
// `own`: what readFileDeliveries returned for this agent. Project order breaks ties between files of the same name.
export async function readRelayedFiles(dataDir, { messages = [], projectIds = [], own = [] } = {}) {
  const answers = answersSinceFounder(messages);
  if (!answers.length) return [];
  const ownAt = new Map(own.map((entry) => [`${entry.projectId}/${entry.name}`, timeOf(entry.at)]));
  const perProject = await Promise.all([...new Set(projectIds)].map(async (projectId) => {
    const dir = path.join(dataDir, "project-files", path.basename(String(projectId)));
    const names = await fs.readdir(dir).catch(() => []);
    const named = names.filter((name) => path.extname(name) && answers.some((answer) => namesFile(answer.text, name)));
    return Promise.all(named.map(async (name) => {
      const stat = await fs.lstat(path.join(dir, name)).catch(() => null);
      if (!stat?.isFile()) return null;
      const depositedAt = Math.floor(stat.mtimeMs);
      if (depositedAt <= (ownAt.get(`${projectId}/${name}`) ?? -Infinity) + OWN_DEPOSIT_SLACK_MS) return null;
      const answer = answers.find((item) => depositedAt >= item.since && depositPrecedes(depositedAt, item.at) && namesFile(item.text, name));
      return answer ? { projectId, name, size: stat.size, extension: path.extname(name).toLowerCase(), at: new Date(depositedAt).toISOString(), replyAt: answer.at } : null;
    }));
  }));
  const seen = new Set();
  return perProject.flat().filter((entry) => {
    const key = entry && `${entry.replyAt}/${entry.name}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
