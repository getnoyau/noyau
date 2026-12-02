// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_MESSAGES = 200;
const HISTORY = 20;
const MAX_TEXT = 8000;
export const PROJECT_CHAT_BACKENDS = ["auto", "antigravity", "codex", "claude", "local"];

// Discussion libre par projet, sans agent ni terminal: chaque réponse passe par llm-proxy.
export class ProjectChatService {
  constructor({ dir, llm, context = async () => "", now = () => new Date() }) {
    Object.assign(this, { dir, llm, context, now });
    this.pending = new Map();
    this.cache = new Map();
  }

  file(projectId) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(projectId))) throw new Error("Projet invalide.");
    return path.join(this.dir, `${projectId}.json`);
  }

  async load(projectId) {
    if (this.cache.has(projectId)) return this.cache.get(projectId);
    const messages = await fs.readFile(this.file(projectId), "utf8").then((text) => JSON.parse(text)?.messages, () => null);
    const value = Array.isArray(messages) ? messages : [];
    this.cache.set(projectId, value);
    return value;
  }

  async save(projectId, messages) {
    const trimmed = messages.slice(-MAX_MESSAGES);
    this.cache.set(projectId, trimmed);
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(projectId), temporary = `${file}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ messages: trimmed }), { mode: 0o600 });
    await fs.rename(temporary, file);
  }

  async view(projectId) {
    return { messages: await this.load(projectId), pending: this.pending.has(projectId) };
  }

  // Réponse en tâche de fond: un moteur CLI derrière le proxy met parfois une minute.
  async send(projectId, text, { author = null, backend = "auto" } = {}) {
    text = String(text || "").trim();
    if (!text) throw new Error("Message vide.");
    if (text.length > MAX_TEXT) throw new Error(`Message trop long : ${MAX_TEXT} caractères maximum.`);
    if (this.pending.has(projectId)) throw Object.assign(new Error("Une réponse est déjà en cours."), { status: 409 });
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
      reply = { id: crypto.randomUUID(), role: "assistant", text: String(result.text || "").trim() || "(réponse vide)", backend: result.backend || null, at: this.now().toISOString() };
    } catch (error) {
      reply = { id: crypto.randomUUID(), role: "assistant", error: true, text: `Réponse impossible : ${String(error?.message || error).slice(0, 300)}`, at: this.now().toISOString() };
    }
    await this.save(projectId, [...await this.load(projectId), reply]);
    return reply;
  }

  async clear(projectId) {
    if (this.pending.has(projectId)) throw Object.assign(new Error("Attends la fin de la réponse en cours."), { status: 409 });
    await this.save(projectId, []);
  }
}

// Contexte court: identité du projet, ses agents et leurs notes durables, jamais de secret ni de conversation d'agent.
export function projectChatSystemPrompt({ project, agents = [], knowledge = "" }) {
  return [
    `Tu discutes avec le fondateur du projet « ${project?.name || "?"} » dans Noyau, son centre de contrôle d'agents IA.`,
    project?.description ? `Description : ${String(project.description).slice(0, 600)}` : null,
    project?.rootPath ? `Dossier du projet : ${project.rootPath}` : null,
    agents.length ? `Agents du projet : ${agents.slice(0, 30).map((agent) => `${agent.name} (${agent.assistant}, ${agent.status})`).join(", ")}.` : null,
    knowledge ? `Notes durables des agents :\n${knowledge}` : null,
    "Tu n'as aucun outil : ni fichier, ni commande, ni accès aux agents. Réponds en français, directement et brièvement. Si une action est nécessaire, dis quel agent lancer ou quoi lui demander.",
  ].filter(Boolean).join("\n");
}
