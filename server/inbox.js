// SPDX-License-Identifier: AGPL-3.0-only
// Boîte de réception: ce que les agents attendent du fondateur, tous projets confondus.
import { echoesBefore, extractQuestions, questionContext } from "../shared/conversation-timeline.js";
import { planAwaiting } from "../shared/plan-mode.js";

const EXCERPT = 220;

export function excerpt(text) {
  return String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().slice(0, EXCERPT);
}

// Dernière réponse finale de l'agent, si rien ne lui a été envoyé depuis.
export function lastReply(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.final === false) continue;
    if (message.direction === "in") return null;
    if (message.direction === "out") return message;
  }
  return null;
}

// judged: sentences the classifier already ruled out; classify: asks it about the others in the background.
export function inboxItem({ state, panePrompt = null, messages = [], ignored = null, judged = () => false, classify = null }) {
  if (state === "limited") return { kind: "limit", text: "Limite de quota atteinte." };
  if (state === "waiting") return { kind: "prompt", text: excerpt(panePrompt?.question) || "Attend ta réponse dans le terminal." };
  if (state === "working") return null;
  const reply = lastReply(messages);
  if (!reply) return null;
  const at = reply.at ? new Date(reply.at).toISOString() : null;
  if (planAwaiting(messages)) return { kind: "plan", text: excerpt(reply.text), at };
  const found = extractQuestions(reply.text, { ignored, echoes: echoesBefore(messages, messages.indexOf(reply)) });
  const questions = found.filter((question) => !judged(question));
  if (questions.length && classify) classify(questions.map((question) => ({ id: `${reply.stableId || reply.at || "reply"}#${found.indexOf(question)}`, question, context: questionContext(reply.text, question), replies: [] })));
  if (questions.length) return { kind: "question", text: excerpt(questions.at(-1)), at, questions: questions.length };
  return { kind: "reply", text: excerpt(reply.text), at };
}

export class InboxService {
  constructor({ read, ttlMs = 15_000, now = () => Date.now() }) {
    Object.assign(this, { read, ttlMs, now });
    this.cache = new Map();
  }

  // Une conversation ne se relit que si l'agent a bougé depuis.
  async messages(session, metadata, state) {
    const key = [metadata.transcriptPath, metadata.threadId, metadata.conversationId, session.activityAt, state].join("|");
    const cached = this.cache.get(session.id);
    if (cached && cached.key === key && this.now() - cached.at < 10 * this.ttlMs) return cached.messages;
    const messages = await this.read(metadata, state).catch(() => []);
    this.cache.set(session.id, { key, at: this.now(), messages });
    return messages;
  }

  // Recherche plein texte dans les derniers messages lus de chaque agent.
  static search(entries, query, limit = 40) {
    const words = String(query || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter((word) => word.length > 1);
    if (!words.length) return [];
    const fold = (text) => String(text || "").toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const hits = [];
    for (const { session, messages } of entries) {
      for (const message of messages) {
        if (message.final === false || !["in", "out"].includes(message.direction)) continue;
        const text = String(message.text || "");
        const folded = fold(text);
        if (!words.every((word) => folded.includes(word))) continue;
        const at = folded.indexOf(words[0]);
        const start = Math.max(0, at - 60);
        hits.push({ sessionId: session.id, name: session.name, projectId: session.projectId || null, direction: message.direction, at: message.at || null, snippet: `${start ? "…" : ""}${text.slice(start, start + 200).replace(/\s+/g, " ").trim()}` });
      }
    }
    return hits.sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))).slice(0, limit);
  }

  forget(ids) {
    for (const id of this.cache.keys()) if (!ids.has(id)) this.cache.delete(id);
  }
}
