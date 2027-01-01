// SPDX-License-Identifier: AGPL-3.0-only
// Inbox: what agents expect from the founder, all projects combined.
import { echoesBefore, extractQuestions } from "../../packages/shared/conversation-timeline.js";
import { planAwaiting } from "../../packages/shared/plan-mode.js";
import { askedAbout, withAsked } from "./permission-subject.js";

const EXCERPT = 220;
const UNKNOWN_ASK = "Waiting for your answer.";
// The cursor of a terminal menu: a text that holds one is the menu itself, or an older one still on the screen.
const MENU_CURSOR = /(?:^|\s)[❯›]\s/;

const oneLine = (text) => String(text || "").replace(/\s+/g, " ").trim();

// Between two words when there is one near the end, never inside a character, and always said.
function cut(text) {
  const chars = [...text];
  if (chars.length <= EXCERPT) return text;
  const start = chars.slice(0, EXCERPT - 1).join("");
  const space = start.lastIndexOf(" ");
  return `${(space > EXCERPT / 2 ? start.slice(0, space) : start).trimEnd()}…`;
}

function excerpt(text) {
  return cut(oneLine(String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>]/g, "")));
}

// What the agent waits for, from the same source as the card. A command keeps every character: it is not Markdown.
function askText(prompt, calls) {
  const asked = askedAbout(prompt, calls);
  if (asked?.source === "call") return cut(oneLine(asked.text));
  const known = (asked ? [asked.text] : [prompt?.question, prompt?.screen?.text]).find((text) => text?.trim() && !MENU_CURSOR.test(text));
  return known ? cut(oneLine(known)) : null;
}

// The agent's last final reply, if nothing has been sent to it since.
function lastReply(messages = []) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.final === false) continue;
    if (message.direction === "in" && message.kind === "incident") continue;
    if (message.direction === "in") return null;
    if (message.direction === "out") return message;
  }
  return null;
}

export function inboxItem({ state, panePrompt = null, calls = [], messages = [], ignored = null }) {
  if (state === "limited") return { kind: "limit", text: "Usage limit reached." };
  if (state === "waiting") {
    const text = askText(panePrompt, calls);
    // Two questions of one agent are told apart, so that clearing one never hides the next.
    const ask = withAsked(panePrompt, calls)?.asked?.key || panePrompt?.fingerprint || "unknown";
    return text ? { kind: "prompt", ask, text } : { kind: "prompt", ask, text: UNKNOWN_ASK, isUnknown: true };
  }
  if (state === "working") return null;
  const reply = lastReply(messages);
  if (!reply) return null;
  const at = reply.at ? new Date(reply.at).toISOString() : null;
  if (planAwaiting(messages)) return { kind: "plan", text: excerpt(reply.text), at };
  const questions = extractQuestions(reply.text, { ignored, echoes: echoesBefore(messages, messages.indexOf(reply)) });
  if (questions.length) return { kind: "question", text: excerpt(questions.at(-1)), at, questions: questions.length };
  return { kind: "reply", text: excerpt(reply.text), at };
}

export class InboxService {
  constructor({ read, ttlMs = 15_000, now = () => Date.now() }) {
    Object.assign(this, { read, ttlMs, now });
    this.cache = new Map();
  }

  // A conversation is only re-read if the agent has moved since.
  async messages(session, metadata, state) {
    const key = [metadata.transcriptPath, metadata.threadId, metadata.conversationId, session.activityAt, state].join("|");
    const cached = this.cache.get(session.id);
    if (cached && cached.key === key && this.now() - cached.at < 10 * this.ttlMs) return cached.messages;
    const messages = await this.read(metadata, state).catch(() => []);
    this.cache.set(session.id, { key, at: this.now(), messages });
    return messages;
  }

  // Full-text search in the latest messages read from each agent.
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
