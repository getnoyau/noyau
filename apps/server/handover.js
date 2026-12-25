// SPDX-License-Identifier: AGPL-3.0-only
import { RESUME_MARKER } from "./resume-marker.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readableTranscript } from "./member-transcripts.js";
import { readTail } from "./platform/file-range.js";

const MAX_THREAD_PATHS = 1024;
const MESSAGE_LIMIT = 30;
const MESSAGE_CHARS = 700;
const TOTAL_CHARS = 14_000;
const ANTIGRAVITY_CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i;
const HANDOVER_REQUEST = /^(?:Prépare passation vers|Prepare (?:a )?handover (?:to|for))\b/i;

// Antigravity's history grows forever: only its end is read.
const HISTORY_TAIL_BYTES = 2 * 1024 * 1024;

function jsonLines(text) {
  return String(text).split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function cleanText(value) {
  return String(value || "")
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, " ")
    .replace(/<turn_aborted>[\s\S]*?<\/turn_aborted>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pickTail(messages) {
  const kept = [];
  let total = 0;
  for (const message of messages.slice(-MESSAGE_LIMIT).reverse()) {
    const text = message.text.slice(0, MESSAGE_CHARS);
    if (!text) continue;
    total += text.length;
    if (total > TOTAL_CHARS) break;
    kept.unshift({ ...message, text });
  }
  return kept;
}

function parseCodexLine(line) {
  if (!line.includes('"message"')) return null;
  try {
    const entry = JSON.parse(line);
    const payload = entry.payload || entry;
    if (payload.type !== "message" || !["user", "assistant"].includes(payload.role)) return null;
    const content = Array.isArray(payload.content) ? payload.content.map((block) => block?.text || "").join(" ") : payload.content;
    const clean = cleanText(content);
    return clean ? { role: payload.role, text: clean } : null;
  } catch {
    return null;
  }
}

export function extractCodexMessages(text) {
  const messages = jsonLines(text).flatMap((entry) => {
    const payload = entry.payload || entry;
    if (payload.type !== "message" || !["user", "assistant"].includes(payload.role)) return [];
    const content = Array.isArray(payload.content) ? payload.content.map((block) => block?.text || "").join(" ") : payload.content;
    const clean = cleanText(content);
    return clean ? [{ role: payload.role, text: clean }] : [];
  });
  return pickTail(messages);
}

function parseClaudeLine(line) {
  if (!line.includes('"user"') && !line.includes('"assistant"')) return null;
  try {
    const entry = JSON.parse(line);
    if (entry.isMeta || !["user", "assistant"].includes(entry.type)) return null;
    const raw = entry.message?.content;
    let text = "";
    if (typeof raw === "string") text = raw;
    else if (Array.isArray(raw)) {
      text = raw.filter((block) => block?.type === "text").map((block) => block.text).join(" ");
    }
    const clean = cleanText(text);
    if (!clean) return null;
    if (entry.type === "assistant" && /^You(?:'|’)ve hit your (?:[\w-]+ )?limit\b/.test(clean)) return null;
    return { role: entry.type, text: clean };
  } catch {
    return null;
  }
}

export function extractClaudeMessages(text) {
  const messages = jsonLines(text).flatMap((entry) => {
    if (!["user", "assistant"].includes(entry.type) || entry.isMeta) return [];
    const raw = entry.message?.content;
    let content = "";
    if (typeof raw === "string") content = raw;
    else if (Array.isArray(raw)) content = raw.filter((block) => block?.type === "text").map((block) => block.text).join(" ");
    const clean = cleanText(content);
    if (!clean || (entry.type === "assistant" && /^You(?:'|’)ve hit your (?:[\w-]+ )?limit\b/.test(clean))) return [];
    return [{ role: entry.type, text: clean }];
  });
  return pickTail(messages);
}

export function antigravityUserText(content) {
  const request = String(content || "").match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i)?.[1] || content;
  const clean = cleanText(request);
  return HANDOVER_REQUEST.test(clean) ? "" : clean;
}

function parseAntigravityLine(line) {
  if (!line.includes('"USER_INPUT"') && !line.includes('"PLANNER_RESPONSE"')) return null;
  try {
    const entry = JSON.parse(line);
    if (entry.type === "USER_INPUT") {
      const clean = antigravityUserText(entry.content);
      return clean ? { role: "user", text: clean } : null;
    }
    if (entry.type === "PLANNER_RESPONSE" && entry.source === "MODEL") {
      const clean = cleanText(entry.content);
      return clean ? { role: "assistant", text: clean } : null;
    }
    return null;
  } catch {
    return null;
  }
}

async function scanTranscriptMessages(file, parseLineFn, limit = MESSAGE_LIMIT, maxBytes = 10 * 1024 * 1024) {
  if (!file) return [];
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    const CHUNK = 512 * 1024;
    let pos = stat.size;
    let bytesRead = 0;
    let remainder = "";
    const collected = [];

    while (pos > 0 && collected.length < limit && bytesRead < maxBytes) {
      const toRead = Math.min(CHUNK, pos);
      pos -= toRead;
      bytesRead += toRead;
      const buffer = Buffer.alloc(toRead);
      await handle.read(buffer, 0, toRead, pos);
      const chunkStr = buffer.toString("utf8") + remainder;
      const lines = chunkStr.split("\n");
      remainder = lines.shift() || "";

      for (let i = lines.length - 1; i >= 0 && collected.length < limit; i--) {
        const line = lines[i].trim();
        if (!line) continue;
        const msg = parseLineFn(line);
        if (msg) collected.push(msg);
      }
    }
    if (remainder && collected.length < limit) {
      const msg = parseLineFn(remainder.trim());
      if (msg) collected.push(msg);
    }
    return pickTail(collected.reverse());
  } finally {
    await handle.close();
  }
}

export function extractAntigravityMessages(text) {
  const messages = jsonLines(text).flatMap((entry) => {
    if (entry.type === "USER_INPUT") {
      const clean = antigravityUserText(entry.content);
      return clean ? [{ role: "user", text: clean }] : [];
    }
    if (entry.type !== "PLANNER_RESPONSE" || entry.source !== "MODEL") return [];
    const clean = cleanText(entry.content);
    return clean ? [{ role: "assistant", text: clean }] : [];
  });
  return pickTail(messages);
}

export function formatHandover({ source, target, cwd, messages }) {
  const labels = { codex: "Codex", claude: "Claude", antigravity: "Antigravity" };
  const sourceLabel = labels[source] || source;
  const targetLabel = labels[target] || target;
  const history = messages.map((message) => `[${message.role === "user" ? "user" : sourceLabel}] ${message.text}`).join("\n");
  return [
    `${RESUME_MARKER} You are ${targetLabel}, taking over from a ${sourceLabel} agent in ${cwd}.`,
    `Here is the raw history of the last conversation, taken directly from local files.`,
    "Use it as context. Check the repository and Git state before making changes, then wait for the user's next request.",
    "",
    `History (last ${messages.length} messages, oldest first):`,
    history,
  ].join("\n");
}

export class HandoverService {
  constructor({
    codexRoot = path.join(os.homedir(), ".codex", "sessions"),
    claudeRoot = path.join(os.homedir(), ".claude", "projects"),
    claudeRootForAccount = null,
    antigravityRoot = path.join(os.homedir(), ".gemini", "antigravity-cli"),
    memberRoot = null,
  } = {}) {
    this.codexRoot = codexRoot;
    this.claudeRoot = claudeRoot;
    this.claudeRootForAccount = claudeRootForAccount;
    this.antigravityRoot = antigravityRoot;
    // memberRoot(engine, entry): where a sandboxed member's agent writes, null for the others.
    this.memberRoot = memberRoot;
  }

  async newestFile(directory, filter = () => true) {
    let entries = [];
    try {
      entries = await fs.readdir(directory, { recursive: true });
    } catch {
      return null;
    }
    const stats = await Promise.all(entries.filter((entry) => entry.endsWith(".jsonl") && filter(entry)).map(async (entry) => {
      const file = path.join(directory, entry);
      try {
        return { file, time: (await fs.stat(file)).mtimeMs };
      } catch {
        return null;
      }
    }));
    return stats.filter(Boolean).sort((left, right) => right.time - left.time)[0]?.file || null;
  }

  async codexFile({ threadId, cwd, strict = false, profileId = null, codexAccountId = null }) {
    const member = this.memberRoot?.("codex", { profileId, codexAccountId });
    const root = member?.root || this.codexRoot;
    if (threadId) {
      // A thread's file does not move: avoid rescanning all of ~/.codex/sessions on every poll.
      this.codexPaths ||= new Map();
      const known = this.codexPaths.get(`${root}|${threadId}`);
      if (known && await readableTranscript(known, member)) return known;
      const match = await this.newestFile(root, (entry) => entry.endsWith(`${threadId}.jsonl`));
      if (await readableTranscript(match, member)) {
        this.codexPaths.set(`${root}|${threadId}`, match);
        if (this.codexPaths.size > MAX_THREAD_PATHS) this.codexPaths.delete(this.codexPaths.keys().next().value);
        return match;
      }
    }
    if (strict) return null;
    if (!cwd) return null;
    // Without threadId, keep the most recent conversation opened on this folder.
    const files = await fs.readdir(root, { recursive: true }).catch(() => []);
    const scored = await Promise.all(files.filter((entry) => entry.endsWith(".jsonl")).map(async (entry) => {
      const file = path.join(root, entry);
      try {
        if (!await readableTranscript(file, member)) return null;
        const stat = await fs.stat(file);
        const handle = await fs.open(file, "r");
        const buffer = Buffer.alloc(Math.min(4096, stat.size));
        await handle.read(buffer, 0, buffer.length, 0);
        await handle.close();
        return buffer.toString("utf8").includes(`"cwd":"${cwd}"`) ? { file, time: stat.mtimeMs } : null;
      } catch {
        return null;
      }
    }));
    return scored.filter(Boolean).sort((left, right) => right.time - left.time)[0]?.file || null;
  }

  async claudeFile({ agentSessionId, cwd, strict = false, claudeAccountId = null, transcriptPath = null, profileId = null }) {
    const member = this.memberRoot?.("claude", { profileId, claudeAccountId });
    if (!member && claudeAccountId && !this.claudeRootForAccount) return null;
    const root = member ? member.root : claudeAccountId ? this.claudeRootForAccount(claudeAccountId) : this.claudeRoot;
    const directory = cwd ? path.join(root, cwd.replace(/[^a-zA-Z0-9]/g, "-")) : null;
    if (agentSessionId && directory && /^[a-zA-Z0-9_-]+$/.test(agentSessionId)) {
      const file = path.join(directory, `${agentSessionId}.jsonl`);
      if (await readableTranscript(file, member)) return file;
      // A session resumed from another folder keeps its original file: follow the one linked by the hook.
      const bound = transcriptPath ? path.resolve(String(transcriptPath)) : null;
      if (bound && path.basename(bound) === `${agentSessionId}.jsonl` && bound.startsWith(path.resolve(root) + path.sep) && await readableTranscript(bound, member)) return bound;
    }
    if (strict || claudeAccountId) return null;
    const newest = directory ? await this.newestFile(directory) : null;
    return await readableTranscript(newest, member) ? newest : null;
  }

  async antigravityFile({ cwd, conversationId, strict = false, profileId = null }) {
    if (!cwd) return null;
    const member = this.memberRoot?.("antigravity", { profileId });
    const root = member?.root || this.antigravityRoot;
    if (conversationId && ANTIGRAVITY_CONVERSATION_ID.test(conversationId)) {
      const file = path.join(root, "brain", conversationId, ".system_generated", "logs", "transcript_full.jsonl");
      if (await readableTranscript(file, member)) return file;
    }
    if (strict) return null;
    const historyFile = path.join(root, "history.jsonl");
    if (member && !await readableTranscript(historyFile, member)) return null;
    const history = jsonLines(await readTail(historyFile, HISTORY_TAIL_BYTES));
    const conversations = history
      .filter((entry) => entry.workspace && path.resolve(entry.workspace) === path.resolve(cwd) && ANTIGRAVITY_CONVERSATION_ID.test(entry.conversationId || ""))
      .sort((left, right) => Number(right.timestamp || 0) - Number(left.timestamp || 0));
    for (const entry of conversations) {
      const file = path.join(root, "brain", entry.conversationId, ".system_generated", "logs", "transcript_full.jsonl");
      if (await readableTranscript(file, member)) return file;
    }
    return null;
  }

  async messages({ assistant, ...entry }) {
    try {
      if (assistant === "codex") {
        const file = await this.codexFile(entry);
        return file ? await scanTranscriptMessages(file, parseCodexLine) : [];
      }
      if (["claude", "claude-design"].includes(assistant)) {
        const file = await this.claudeFile(entry);
        return file ? await scanTranscriptMessages(file, parseClaudeLine) : [];
      }
      if (assistant === "antigravity") {
        const file = await this.antigravityFile(entry);
        return file ? await scanTranscriptMessages(file, parseAntigravityLine) : [];
      }
    } catch { /* unreadable transcript */ }
    return [];
  }

  async prompt({ assistant, target, ...entry }) {
    const messages = await this.messages({ assistant, ...entry });
    if (!messages.length) return null;
    return formatHandover({ source: assistant, target, cwd: entry.cwd, messages });
  }
}
