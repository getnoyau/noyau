// SPDX-License-Identifier: AGPL-3.0-only
// Gathers what the next engine needs from the conversation, the agent's memory, Git, the tasks and the subagents.
import { createReadStream } from "node:fs";
import readline from "node:readline";
import { agentTranscriptFile, readAgentConversation, storedHistory } from "../agent-conversation.js";
import { redactMemory } from "../agent-memory.js";
import { projectExecFile } from "../project-exec.js";
import { RESUME_MARKER } from "../resume-marker.js";
import { conversationEvents, mayHoldMessage, parseTranscriptLine } from "../transcript-events.js";
import { listHandovers } from "../memory/handover-store.js";
import { buildHandover, numberMessages, packetId } from "../memory/handover-packet.js";
import { workText } from "../memory/memory-brief.js";

// Messages read per side: as many as the conversation view can show.
const DEPTH = 200;
const HEAD_BYTES = 4 * 1024 * 1024;
const HEAD_ENTRIES = 40;
const GIT_TIMEOUT_MS = 5000;
const DONE = new Set(["done", "archived"]);

const git = (cwd, args) => projectExecFile("git", ["-C", cwd, ...args], { timeout: GIT_TIMEOUT_MS }).then(({ stdout }) => stdout, () => "");
const isFirstRequest = (message) => message.direction === "in" && message.kind !== "incident" && !message.text.startsWith(RESUME_MARKER);

// Long conversations are read from their end: their first request, which says what the work is for, is at the start of the file.
async function requestAtStart(file, assistant) {
  const entries = [];
  const lines = readline.createInterface({ input: createReadStream(file, { end: HEAD_BYTES }), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!mayHoldMessage(line, assistant)) continue;
      const entry = parseTranscriptLine(line, assistant);
      if (entry) entries.push(entry);
      if (entries.length >= HEAD_ENTRIES) break;
    }
  } finally { lines.close(); }
  return conversationEvents(entries, { notes: true }).find(isFirstRequest) || null;
}

export class HandoverContext {
  constructor({ handover, agentMap, agentMemory, tmux, subagentReader = null, openTodos = async () => [] }) {
    Object.assign(this, { handover, agentMap, agentMemory, tmux, subagentReader, openTodos });
  }

  // The first request comes from the last handover when there is one: it was already carried from engine to engine.
  async firstRequest(metadata, conversation, directory) {
    if (!conversation.partial && !(await storedHistory(metadata)).length) return null;
    const carried = (await listHandovers(directory)).at(-1)?.messages.find(isFirstRequest);
    if (carried) return carried;
    const file = await agentTranscriptFile(metadata, this.handover).catch(() => null);
    return file && !file.endsWith(".gz") ? requestAtStart(file, metadata.assistant).catch(() => null) : null;
  }

  async messages(metadata, directory) {
    const conversation = await readAgentConversation(metadata, { handover: this.handover, agentMap: this.agentMap, depth: DEPTH });
    const first = await this.firstRequest(metadata, conversation, directory);
    const isKnown = !first || conversation.messages.some((message) => message.text === first.text || (first.at && message.at === first.at));
    const messages = isKnown ? conversation.messages : [first, ...conversation.messages];
    return numberMessages(messages.map((message) => ({ ...message, text: `${redactMemory(message.text)}${message.truncated ? "\n[the rest of this message is only in the previous engine's own files]" : ""}` })));
  }

  /** @returns { id, prompt, included, omitted, shortened }, saved on disk unless isPreview, or null when there is no conversation to hand over. */
  async build({ session, metadata, source, target, goal = "", identity = "", summary = "", isRemote = false, isPreview = false, onPart }) {
    const { agentMemory } = this;
    const location = agentMemory.location(session.id, metadata);
    const cwd = session.cwd || metadata.cwd;
    const [messages, state, status, log, branch, todos, subagents] = await Promise.all([
      this.messages({ ...metadata, assistant: session.assistant }, location.directory),
      agentMemory.read(session.id, metadata),
      git(cwd, ["status", "--short"]), git(cwd, ["log", "--oneline", "-5"]), git(cwd, ["branch", "--show-current"]),
      metadata.projectId ? this.openTodos(metadata).catch(() => []) : [],
      metadata.transcriptPath && this.subagentReader ? this.subagentReader.list(metadata.transcriptPath).catch(() => []) : [],
    ]);
    if (!messages.length) return null;
    const id = packetId();
    const built = buildHandover({
      id, source, target, cwd, messages, goal, identity,
      summary: redactMemory(summary),
      work: workText(state.work),
      tokens: agentMemory.budgets().handover,
      recall: isRemote ? null : `${agentMemory.command(location.agentId)} recall`,
      isHeld: Boolean(this.tmux.isHeld?.(session.id)),
      git: { status, log, branch: branch.trim() },
      todos: todos.filter((todo) => todo.projectId === metadata.projectId && !DONE.has(todo.status)),
      subagents, onPart,
    });
    const prompt = redactMemory(built.prompt);
    if (!isPreview) await agentMemory.recordHandover(session.id, metadata, { id, at: new Date().toISOString(), from: session.assistant, to: target, messages, included: built.included, shortened: built.shortened, prompt });
    return { ...built, id, prompt };
  }
}
