// SPDX-License-Identifier: AGPL-3.0-only
// Durable notes written by every agent of a project, for the agents that join it and for the memory search.
import fs from "node:fs/promises";
import path from "node:path";
import { activeNotes } from "../memory-notes.js";

const LIST_TTL_MS = 60_000;
const LINE_CHARS = 400;

export class TeamNotes {
  constructor({ root }) {
    this.root = root;
    this.files = new Map();
    this.cache = new Map();
  }

  // Notes of every agent of this machine, read again only when their file changed.
  async entryOf(file) {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) { this.files.delete(file); return null; }
    const known = this.files.get(file);
    if (known?.mtimeMs === stat.mtimeMs && known.size === stat.size) return known;
    const state = await fs.readFile(file, "utf8").then(JSON.parse, () => null);
    const entry = { mtimeMs: stat.mtimeMs, size: stat.size, scope: state?.scope || null, records: state ? activeNotes(state).filter((record) => record.text.trim()).map(({ id, text, createdAt }) => ({ id, text, createdAt })) : [] };
    this.files.set(file, entry);
    return entry;
  }

  // Agents of the same project, whoever owns them; without a project, only the same owner's agents in the same folder.
  async entries(scope) {
    const key = `${scope.projectId || ""}|${scope.projectId ? "" : `${scope.cwd}|${scope.profileId || ""}`}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < LIST_TTL_MS) return cached.entries;
    const agents = (await fs.readdir(this.root, { withFileTypes: true }).catch(() => [])).filter((agent) => agent.isDirectory() && /^noyau-[a-zA-Z0-9_-]{1,74}$/.test(agent.name));
    const entries = (await Promise.all(agents.map(async (agent) => {
      const folders = (await fs.readdir(path.join(this.root, agent.name)).catch(() => [])).filter((name) => /^[a-f0-9]{24}$/.test(name));
      return Promise.all(folders.map(async (folder) => {
        const entry = await this.entryOf(path.join(this.root, agent.name, folder, "memory.json"));
        const isSame = scope.projectId ? entry?.scope?.projectId === scope.projectId
          : !entry?.scope?.projectId && entry?.scope?.cwd === scope.cwd && (entry.scope.profileId || null) === (scope.profileId || null);
        return isSame && entry.records.length ? { agentId: agent.name, at: entry.mtimeMs, records: entry.records } : null;
      }));
    }))).flat().filter(Boolean).sort((left, right) => right.at - left.at);
    this.cache.set(key, { at: Date.now(), entries });
    return entries;
  }

  // Durable notes from other agents of the same project: a new agent inherits what the team has learned
  // without rereading their conversations.
  async lines(scope, excludeAgentId, { limit = 1500, maxAgeMs = Infinity } = {}) {
    const seen = new Set(), lines = [];
    let size = 0;
    for (const entry of await this.entries(scope)) {
      if (entry.agentId === excludeAgentId || Date.now() - entry.at > maxAgeMs) continue;
      // A heading without its section says nothing here.
      for (const line of entry.records.flatMap((record) => record.text.split(/\n+/)).map((item) => item.trim()).filter((item) => item && !/^(?:[-*]\s*)?#{1,6}\s/.test(item))) {
        const fingerprint = line.toLowerCase().replace(/\s+/g, " ").slice(0, 120);
        if (seen.has(fingerprint)) continue;
        const text = `- ${line.replace(/^[-*]\s*/, "")}`;
        // A long line is left to the search rather than cut.
        if (text.length > LINE_CHARS || size + text.length + 1 > limit) continue;
        seen.add(fingerprint); lines.push(text); size += text.length + 1;
      }
      if (size >= limit * 0.95) break;
    }
    return lines.join("\n");
  }
}
