// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

const MAX_MESSAGES = 200;
const HISTORY = 20;
const MAX_TEXT = 8000;
const PROJECT_CHAT_BACKENDS = ["auto", "antigravity", "codex", "claude", "local"];

// Free-form per-project discussion, no agent or terminal: each reply goes through llm-proxy.
export class ProjectChatService {
  constructor({ dir, llm, context = async () => "", now = () => new Date() }) {
    Object.assign(this, { dir, llm, context, now });
    this.pending = new Map();
    this.cache = new Map();
  }

  file(projectId) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(projectId))) throw new Error("Invalid project.");
    return path.join(this.dir, `${projectId}.json`);
  }

  async load(projectId) {
    if (this.cache.has(projectId)) return this.cache.get(projectId);
    const messages = await readJsonFile(this.file(projectId), null).then((value) => value?.messages, () => null);
    const value = Array.isArray(messages) ? messages : [];
    this.cache.set(projectId, value);
    return value;
  }

  async save(projectId, messages) {
    const trimmed = messages.slice(-MAX_MESSAGES);
    this.cache.set(projectId, trimmed);
    await writeJsonAtomic(this.file(projectId), { messages: trimmed }, { space: 0, newline: false, dirMode: 0o700 });
  }

  async view(projectId) {
    return { messages: await this.load(projectId), pending: this.pending.has(projectId) };
  }

  // Reply in the background: a CLI engine behind the proxy sometimes takes a minute.
  async send(projectId, text, { author = null, backend = "auto" } = {}) {
    text = String(text || "").trim();
    if (!text) throw new Error("Empty message.");
    if (text.length > MAX_TEXT) throw new Error(`Message too long: ${MAX_TEXT} characters maximum.`);
    if (this.pending.has(projectId)) throw Object.assign(new Error("A reply is already in progress."), { status: 409 });
    if (!PROJECT_CHAT_BACKENDS.includes(backend)) backend = "auto";
    const messages = [...await this.load(projectId), { id: crypto.randomUUID(), role: "user", text, author, at: this.now().toISOString() }];
    await this.save(projectId, messages);
    const job = this.answer(projectId, messages, backend).finally(() => this.pending.delete(projectId));
    this.pending.set(projectId, job);
    return { messages, pending: true, job };
  }

  async answer(projectId, messages, backend) {
    let reply;
    try {
      const system = await this.context(projectId).catch(() => "");
      const history = messages.filter((message) => message.role === "user" || (message.role === "assistant" && !message.error)).slice(-HISTORY).map((message) => ({ role: message.role, content: message.text }));
      const result = await this.llm({ messages: [{ role: "system", content: system }, ...history], backend });
      reply = { id: crypto.randomUUID(), role: "assistant", text: String(result.text || "").trim() || "(empty reply)", backend: result.backend || null, at: this.now().toISOString() };
    } catch (error) {
      reply = { id: crypto.randomUUID(), role: "assistant", error: true, text: `Unable to reply: ${String(error?.message || error).slice(0, 300)}`, at: this.now().toISOString() };
    }
    await this.save(projectId, [...await this.load(projectId), reply]);
    return reply;
  }

  async clear(projectId) {
    if (this.pending.has(projectId)) throw Object.assign(new Error("Wait for the current reply to finish."), { status: 409 });
    await this.save(projectId, []);
  }
}

// Short context: project identity, its agents and their durable notes, never a secret or an agent conversation.
export function projectChatSystemPrompt({ project, agents = [], knowledge = "" }) {
  return [
    `You are chatting with the founder of the "${project?.name || "?"}" project in Noyau, their AI agent command center.`,
    project?.description ? `Description: ${String(project.description).slice(0, 600)}` : null,
    project?.rootPath ? `Project folder: ${project.rootPath}` : null,
    agents.length ? `Project agents: ${agents.slice(0, 30).map((agent) => `${agent.name} (${agent.assistant}, ${agent.status})`).join(", ")}.` : null,
    knowledge ? `Durable agent notes:\n${knowledge}` : null,
    "You have no tools: no files, no commands, no agent access. Reply in the founder's language: answer the question directly, at the length it needs. If an action is needed, say which agent to launch or what to ask it.",
  ].filter(Boolean).join("\n");
}
