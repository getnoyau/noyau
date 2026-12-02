// SPDX-License-Identifier: AGPL-3.0-only
// Conversations ouvertes hors de Noyau (Claude Code, Codex, Pi) : liste des récentes et reprise dans un agent Noyau.
// Lecture seule des fichiers des CLI ; seul le début de chaque fichier est lu.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";

const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const HEAD_BYTES = 256 * 1024;
const PER_SOURCE = 150;
const TITLE_CHARS = 140;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const NATIVE_SOURCES = {
  claude: { label: "Claude Code", assistant: "claude" },
  codex: { label: "Codex", assistant: "codex" },
  pi: { label: "Pi", assistant: "pi" },
};

// Storage maintenance compresses idle transcripts: their head is read through gunzip, stopping early.
async function readGzipHead(file, bytes) {
  const chunks = [];
  let total = 0;
  const stream = createReadStream(file).pipe(createGunzip());
  try {
    for await (const chunk of stream) { chunks.push(chunk); total += chunk.length; if (total >= bytes) break; }
  } finally { stream.destroy(); }
  const text = Buffer.concat(chunks).subarray(0, bytes).toString("utf8");
  return total >= bytes ? text.slice(0, text.lastIndexOf("\n") + 1) : text;
}

const TRANSCRIPT = /\.jsonl(\.gz)?$/;
export const transcriptBase = (file) => path.basename(String(file)).replace(TRANSCRIPT, "");

async function readHead(file, bytes = HEAD_BYTES) {
  if (file.endsWith(".gz")) return readGzipHead(file, bytes);
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    // Dernière ligne éventuellement coupée : écartée.
    return bytesRead === bytes ? text.slice(0, text.lastIndexOf("\n") + 1) : text;
  } finally { await handle.close(); }
}

function* entries(text) {
  for (const line of String(text).split("\n")) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch {}
  }
}

const blockText = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.filter((block) => ["text", "input_text", "output_text"].includes(block?.type)).map((block) => block.text || "").join(" ") : "");

// Texte tapé par la personne : les blocs injectés (rappels, contexte, commandes locales) ne font pas un titre.
export function promptTitle(raw) {
  const text = String(raw || "").replace(/<([\w-]+)>[\s\S]*?<\/\1>/g, " ").replace(/\s+/g, " ").trim();
  if (!text || text.startsWith("Caveat:") || text.startsWith("# AGENTS.md")) return "";
  return text.length > TITLE_CHARS ? `${text.slice(0, TITLE_CHARS - 1)}…` : text;
}

export function parseClaudeHead(text) {
  let id = null, cwd = null, title = "", interactive = true, messages = 0;
  for (const entry of entries(text)) {
    id ||= SESSION_ID.test(entry.sessionId || "") ? entry.sessionId : null;
    if (entry.type !== "user" && entry.type !== "assistant") continue;
    cwd ||= typeof entry.cwd === "string" ? entry.cwd : null;
    if (entry.entrypoint && entry.entrypoint !== "cli") interactive = false;
    if (entry.isSidechain || entry.isMeta) continue;
    messages += 1;
    if (!title && entry.type === "user") title = promptTitle(blockText(entry.message?.content));
  }
  return id && cwd && interactive ? { id, cwd, title, messages } : null;
}

export function parseCodexHead(text) {
  let id = null, cwd = null, title = "", interactive = true, messages = 0;
  for (const entry of entries(text)) {
    const payload = entry.payload || {};
    if (entry.type === "session_meta") {
      id = SESSION_ID.test(payload.id || "") ? payload.id : null;
      cwd = typeof payload.cwd === "string" ? payload.cwd : null;
      if (payload.source === "exec" || payload.originator === "codex_exec") interactive = false;
      continue;
    }
    // Selon la version de Codex : message de conversation (response_item) ou événement user_message.
    const role = entry.type === "response_item" && payload.type === "message" ? payload.role : entry.type === "event_msg" && payload.type === "user_message" ? "user" : null;
    if (role !== "user" && role !== "assistant") continue;
    const text = promptTitle(entry.type === "event_msg" ? payload.message : blockText(payload.content));
    if (!text) continue;
    messages += 1;
    title ||= role === "user" ? text : "";
  }
  return id && cwd && interactive ? { id, cwd, title, messages } : null;
}

export function parsePiHead(text) {
  let id = null, cwd = null, title = "", messages = 0;
  for (const entry of entries(text)) {
    if (entry.type === "session") { id = String(entry.id || "") || null; cwd = typeof entry.cwd === "string" ? entry.cwd : null; continue; }
    const role = entry.type === "message" ? entry.message?.role : null;
    if (role !== "user" && role !== "assistant") continue;
    messages += 1;
    if (!title && role === "user") title = promptTitle(blockText(entry.message?.content));
  }
  return id && cwd ? { id, cwd, title, messages } : null;
}

async function listFiles(dir, depth, match) {
  const found = [];
  async function walk(current, level) {
    const items = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const item of items) {
      const full = path.join(current, item.name);
      if (item.isDirectory() && level < depth) await walk(full, level + 1);
      else if (item.isFile() && level === depth && match(item.name)) found.push(full);
    }
  }
  await walk(dir, 0);
  return found;
}

async function recent(files, now) {
  const stats = await Promise.all(files.map((file) => fs.stat(file).then((stat) => ({ file, mtimeMs: stat.mtimeMs, size: stat.size }), () => null)));
  return stats.filter((item) => item && item.size > 0 && now - item.mtimeMs < MAX_AGE_MS).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, PER_SOURCE);
}

export class NativeSessions {
  // claudeRoots : ~/.claude et le dossier de chaque compte Claude géré (même conversation copiée = gardée une fois).
  constructor({ home = os.homedir(), claudeRoots = () => [], codexRoot = null, piRoot = null, now = Date.now } = {}) {
    this.home = home;
    this.claudeRoots = claudeRoots;
    this.codexRoot = codexRoot || path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions");
    this.piRoot = piRoot || path.join(home, ".pi", "agent", "sessions");
    this.now = now;
  }

  async scanSource(source) {
    const now = this.now();
    let files = [];
    if (source === "claude") {
      const roots = [path.join(this.home, ".claude"), ...(await this.claudeRoots())];
      for (const root of [...new Set(roots)]) files.push(...await listFiles(path.join(root, "projects"), 1, (name) => TRANSCRIPT.test(name)));
    } else if (source === "codex") files = await listFiles(this.codexRoot, 3, (name) => name.startsWith("rollout-") && TRANSCRIPT.test(name));
    else if (source === "pi") files = await listFiles(this.piRoot, 1, (name) => name.endsWith(".jsonl"));
    const parse = { claude: parseClaudeHead, codex: parseCodexHead, pi: parsePiHead }[source];
    const rows = [];
    for (const item of await recent(files, now)) {
      const head = await readHead(item.file).catch(() => "");
      const parsed = parse(head);
      if (!parsed) continue;
      rows.push({ source, ...parsed, file: item.file, updatedAt: new Date(item.mtimeMs).toISOString() });
    }
    return rows;
  }

  // used : identifiants et fichiers déjà repris par un agent Noyau.
  async list({ used = new Set() } = {}) {
    const all = (await Promise.all(Object.keys(NATIVE_SOURCES).map((source) => this.scanSource(source).catch(() => [])))).flat();
    const seen = new Set();
    const rows = [];
    for (const row of all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      const key = `${row.source}:${row.id}`;
      if (seen.has(key) || used.has(row.id) || used.has(row.file) || used.has(transcriptBase(row.file))) continue;
      seen.add(key);
      rows.push(row);
    }
    return rows;
  }
}

// Identifiants de conversation déjà rattachés à un agent Noyau.
export function usedSessionKeys(metadatas = []) {
  const used = new Set();
  for (const metadata of Array.isArray(metadatas) ? metadatas : Object.values(metadatas || {})) {
    for (const value of [metadata?.agentSessionId, metadata?.threadId, metadata?.conversationId]) if (value) used.add(String(value));
    if (metadata?.transcriptPath) used.add(path.basename(String(metadata.transcriptPath), ".jsonl"));
  }
  return used;
}

// Paramètres de reprise pour tmux.create : jamais de chemin venu du navigateur, seulement ceux du relevé.
export function importLaunch(row) {
  const source = NATIVE_SOURCES[row?.source];
  if (!source) throw new Error("Source de conversation inconnue.");
  const name = (row.title || `${source.label} ${path.basename(row.cwd)}`).replace(/\s+/g, " ").slice(0, 60).trim();
  const base = { assistant: source.assistant, cwd: row.cwd, name, description: `Conversation ${source.label} reprise dans Noyau.` };
  if (row.source === "claude") return { ...base, agentSessionId: row.id, transcriptPath: String(row.file).replace(/\.gz$/, "") };
  if (row.source === "codex") return { ...base, threadId: row.id };
  return { ...base, agentSessionId: row.file };
}
