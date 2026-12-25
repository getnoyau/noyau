#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Replays the memory and handovers of a real Noyau on a temporary copy, and prints figures only: never a name, never a text.
// Usage: node scripts/memory-replay.mjs [--level balanced] [--data <.data folder>] [--seconds 40]
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MEMORY_LEVEL, isMemoryLevel, memoryBudgets } from "../packages/shared/memory-levels.js";
import { readAgentConversation, setConversationHistoryReader } from "../apps/server/agent-conversation.js";
import { AgentMapService } from "../apps/server/agent-map.js";
import { AgentMemoryService, redactMemory } from "../apps/server/agent-memory.js";
import { HandoverService } from "../apps/server/handover.js";
import { ProjectFacts } from "../apps/server/memory/project-facts.js";
import { readJsonFile } from "../apps/server/json-file.js";
import { HandoverContext } from "../apps/server/sessions/handover-context.js";

const option = (name, fallback) => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : fallback; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(option("data", process.env.NOYAU_DATA_DIR || path.join(root, ".data")));
const level = option("level", DEFAULT_MEMORY_LEVEL);
if (!isMemoryLevel(level)) throw new Error(`Unknown level: ${level}`);
const deadline = Date.now() + Number(option("seconds", 40)) * 1000;

const at = (values, share) => (values.length ? [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * share)] : null);
const spread = (values) => ({ p50: Math.round(at(values, 0.5) ?? 0), p95: Math.round(at(values, 0.95) ?? 0), max: Math.round(at(values, 1) ?? 0) });
const timed = async (work) => { const start = performance.now(); const value = await work(); return { value, ms: performance.now() - start }; };
const flat = (text) => redactMemory(text).replace(/\s+/g, " ").trim();

const copy = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-memory-replay-"));
try {
  await fs.cp(path.join(dataDir, "agent-memory"), path.join(copy, "agent-memory"), { recursive: true, filter: (file) => !file.endsWith(`${path.sep}history`) });
  await fs.cp(path.join(dataDir, "project-memory"), path.join(copy, "project-memory"), { recursive: true }).catch(() => {});
  const sessions = JSON.parse(await fs.readFile(path.join(dataDir, "sessions.json"), "utf8"));
  setConversationHistoryReader((metadata) => readJsonFile(path.join(dataDir, "conversation-history", `${metadata.conversationHistoryRef}.json`), []));
  const store = { get: (id) => sessions[id], all: () => sessions, set: async () => {} };
  const accounts = path.join(os.homedir(), ".local/share/noyau/claude-accounts");
  const handover = new HandoverService({ claudeRootForAccount: (id) => path.join(accounts, id, "projects") });
  const budgets = memoryBudgets(level);
  const agentMemory = new AgentMemoryService({ root: path.join(copy, "agent-memory"), store, handover, budgets: () => budgets, facts: new ProjectFacts({ root: path.join(copy, "project-memory") }), script: path.join(root, "scripts/noyau-agent.mjs") });
  const agentMap = new AgentMapService({ store, handover, workspaceRoot: copy });
  const context = new HandoverContext({ handover, agentMap, agentMemory, tmux: {} });
  const agents = Object.entries(sessions).filter(([, entry]) => entry?.cwd && ["claude", "codex", "antigravity"].includes(entry.assistant));

  const launch = { ms: [], tokens: [], over: 0, failed: 0 };
  for (const [id, entry] of agents) {
    try {
      const { value, ms } = await timed(() => agentMemory.brief(id, entry));
      launch.ms.push(ms); launch.tokens.push(value.length / 4);
      if (value.length > budgets.launch * 4 + 1) launch.over += 1;
    } catch { launch.failed += 1; }
  }

  const moves = { ms: [], tokens: [], over: 0, failed: 0, unread: 0, notReached: 0, lastReplyWhole: 0, lastReplyShortened: 0, lastReplyMissing: 0, lastRequestMissing: 0 };
  for (const [id, entry] of agents) {
    if (Date.now() > deadline) { moves.notReached += 1; continue; }
    try {
      const { messages = [] } = await readAgentConversation(entry, { handover, agentMap, depth: 200 });
      const { value: built, ms } = await timed(() => context.build({ session: { id, assistant: entry.assistant, cwd: entry.cwd }, metadata: entry, source: "A", target: "B" }));
      const prompt = built?.prompt;
      if (!prompt) { moves.unread += 1; continue; }
      moves.ms.push(ms); moves.tokens.push(prompt.length / 4);
      if (prompt.length > budgets.handover * 4) moves.over += 1;
      const text = prompt.replace(/\s+/g, " ");
      const reply = messages.findLast((message) => message.direction === "out" && message.final !== false && message.text.trim());
      const request = messages.findLast((message) => message.direction === "in" && message.kind !== "incident" && message.text.trim());
      if (reply) {
        const whole = flat(reply.text);
        moves[text.includes(whole) ? "lastReplyWhole" : text.includes(whole.slice(0, 40)) ? "lastReplyShortened" : "lastReplyMissing"] += 1;
      }
      if (request && !text.includes(flat(request.text).slice(0, 40))) moves.lastRequestMissing += 1;
    } catch { moves.failed += 1; }
  }
  const figures = ({ ms, tokens, ...rest }) => ({ count: ms.length, ms: spread(ms), tokens: spread(tokens), ...rest });
  process.stdout.write(`${JSON.stringify({ level, budgets, agents: agents.length, launch: figures(launch), handover: figures(moves) }, null, 2)}\n`);
} finally {
  await fs.rm(copy, { recursive: true, force: true });
}
