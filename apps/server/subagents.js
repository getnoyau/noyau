// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { endsTurn } from "./transcript-events.js";

const STALE_MS = 15 * 60_000;
const KEEP_MS = 7 * 86_400_000;
const EDGE_BYTES = 64 * 1024;
const MAX_TAIL_BYTES = 4 * 1024 * 1024;
const TEXT_CHARS = 8000;

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block?.type === "text").map((block) => block.text || "").join("\n");
}

function parseLines(text) {
  return text.split("\n").flatMap((line) => {
    try { return line.trim() ? [JSON.parse(line)] : []; } catch { return []; }
  });
}

const hasTurn = (text) => parseLines(text).some((entry) => entry.type === "assistant" || entry.type === "user");

// The last lines can be one huge attachment or tool result: widen the tail until a real turn shows, or the end state is unknowable.
async function readEdges(file, size) {
  const handle = await fs.open(file, "r");
  try {
    const read = async (position, length) => {
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      return buffer.toString("utf8");
    };
    let span = EDGE_BYTES, tail = "";
    for (;;) {
      const length = Math.min(size, span);
      tail = await read(size - length, length);
      if (length >= size || span >= MAX_TAIL_BYTES || hasTurn(tail)) break;
      span *= 4;
    }
    return { head: await read(0, Math.min(size, EDGE_BYTES)), tail };
  } finally {
    await handle.close();
  }
}

// Claude writes each background subagent next to its parent transcript; the parent's screen says nothing about them.
export function summarizeSubagent({ head, tail, meta = {}, id, mtimeMs, now }) {
  const first = parseLines(head).find((entry) => entry.type === "user");
  const entries = parseLines(tail).filter((entry) => entry.type === "assistant" || entry.type === "user");
  const last = entries.at(-1);
  const assistants = entries.filter((entry) => entry.type === "assistant");
  const lastAssistant = assistants.at(-1);
  const stop = lastAssistant?.message?.stop_reason;
  const interrupted = last?.type === "user" && /^\[Request interrupted/.test(textOf(last.message?.content));
  const finished = interrupted || (last?.type === "assistant" && endsTurn(stop) === true);
  const lastTool = (lastAssistant?.message?.content || []).filter?.((block) => block?.type === "tool_use").at(-1)?.name || null;
  const lastText = [...assistants].reverse().map((entry) => textOf(entry.message?.content).trim()).find(Boolean) || "";
  return {
    id,
    description: meta.description || null,
    type: meta.agentType || null,
    worktreePath: meta.worktreePath || null,
    running: !finished && now - mtimeMs < STALE_MS,
    interrupted,
    startedAt: first?.timestamp || null,
    updatedAt: new Date(mtimeMs).toISOString(),
    prompt: textOf(first?.message?.content).slice(0, TEXT_CHARS),
    lastTool,
    lastText: lastText.slice(0, TEXT_CHARS),
  };
}

// Files summarized at once: enough to overlap the I/O, few enough not to crowd the shared threadpool.
const PARALLEL_FILES = 8;

export class SubagentReader {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.cache = new Map();
    this.inflight = new Map();
    this.last = new Map();
  }

  // Callers asking for the same transcript at once (conversation, session list, status) share one directory read.
  list(transcriptPath) {
    if (!transcriptPath) return Promise.resolve([]);
    const pending = this.inflight.get(transcriptPath);
    if (pending) return pending;
    const run = this.read(transcriptPath).then((results) => {
      this.last.delete(transcriptPath);
      this.last.set(transcriptPath, results);
      if (this.last.size > 200) this.last.delete(this.last.keys().next().value);
      return results;
    }).finally(() => this.inflight.delete(transcriptPath));
    this.inflight.set(transcriptPath, run);
    return run;
  }

  // Last list read for this transcript, or null: a reader that cannot wait answers with it while the refresh finishes.
  known(transcriptPath) {
    return this.last.get(transcriptPath) || null;
  }

  async read(transcriptPath) {
    const directory = path.join(transcriptPath.replace(/\.jsonl$/, ""), "subagents");
    const names = (await fs.readdir(directory).catch(() => [])).filter((name) => name.endsWith(".jsonl"));
    const now = this.now();
    const results = [];
    for (let index = 0; index < names.length; index += PARALLEL_FILES) {
      const batch = await Promise.all(names.slice(index, index + PARALLEL_FILES).map((name) => this.summary(directory, name, now)));
      results.push(...batch.filter(Boolean));
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async summary(directory, name, now) {
    const file = path.join(directory, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat || now - stat.mtimeMs > KEEP_MS) return null;
    const key = `${stat.size}:${stat.mtimeMs}`;
    let summary = this.cache.get(file)?.key === key ? this.cache.get(file).summary : null;
    if (!summary) {
      const [edges, meta] = await Promise.all([
        readEdges(file, stat.size).catch(() => null),
        fs.readFile(file.replace(/\.jsonl$/, ".meta.json"), "utf8").then(JSON.parse).catch(() => ({})),
      ]);
      if (!edges) return null;
      summary = summarizeSubagent({ ...edges, meta, id: name.replace(/^agent-|\.jsonl$/g, ""), mtimeMs: stat.mtimeMs, now });
      this.cache.set(file, { key, summary });
      if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value);
    }
    // A silent subagent goes stale without its file changing.
    return { ...summary, running: summary.running && now - stat.mtimeMs < STALE_MS };
  }
}
