// SPDX-License-Identifier: AGPL-3.0-only
// Agent transcripts (Claude, Codex, Antigravity JSONL) turned into neutral conversation events: who asked what, and the reply.
import { isWakeLine, joinedMessages } from "./sessions/inbox-line.js";
import { parseDelegate } from "../../packages/shared/delegate.js";
import { OTHER_PROJECT_NOTICE } from "../../packages/shared/inter-agent-thread.js";

const withoutNotice = (text) => (text.startsWith(OTHER_PROJECT_NOTICE) ? text.slice(OTHER_PROJECT_NOTICE.length).trim() : text);
const INTER_AGENT = /^\[Message inter-agent de « ([^»]+?) »\]:?\s*/;
const INCIDENT = /^\[(?:Incident|Check|Contrôle)\]\s*/;
// Noyau speaking for itself: a mission to continue, an answer given on a board, the screen handed back.
const NOTICE = /^\[Noyau\]\s*/;
const MISSION_CYCLE = /^\[Mission\]\s*/;
// Codex also injects its environment context and AGENTS.md instructions as "user" messages.
const SKIPPED_USER = /^(<(command-|local-command|task-notification|bash-|user-prompt-submit-hook|environment_context>|user_instructions>|turn_aborted>)|# AGENTS\.md instructions for |\[Request interrupted|Caveat: |This session is being continued)/;

export function cleanText(value) {
  return String(value || "")
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, " ")
    .replace(/<\/?pasted_content[^>]*>/g, " ")
    .replace(/<turn_aborted>[\s\S]*?<\/turn_aborted>/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function senderName(raw) {
  return String(raw || "").replace(/\s*\(Projet [^)]*\)\s*$/, "").trim();
}

// Accept current and legacy descriptions written by agent-tools.create.
export function creatorOf(description) {
  const match = String(description || "").match(/^(?:Created by|Créé par) (.+?)\s*:\s+([\s\S]*)$/);
  return match ? { name: senderName(match[1]), prompt: match[2].trim() } : null;
}

// Memory preamble injected at launch (Codex without developer_instructions, Antigravity, generic engines):
// not a founder message; only the instruction after it is.
export function stripMemoryPreamble(text) {
  const value = String(text || "");
  if (!/^\s*(?:\[noyau:memory\]|MÉMOIRE NOYAU COMMUNE)/.test(value)) return value;
  const end = value.indexOf("</noyau_memory_data>");
  if (end < 0) return "";
  return value.slice(end + "</noyau_memory_data>".length).replace(/^\s*(?:Review this memory|Relis cette mémoire)[^\n]*\n?/, "").trim();
}

// Human or inter-agent request; null for noise (commands, hooks, tool results).
export function classifyUserText(raw, creator = null) {
  const text = cleanText(stripMemoryPreamble(raw));
  if (!text) return null;
  const inter = text.match(INTER_AGENT);
  if (inter) return { from: senderName(inter[1]), kind: "agent", text: withoutNotice(text.slice(inter.index + inter[0].length).trim()) || text };
  // Sent by Noyau's monitoring, never by the founder.
  if (INCIDENT.test(text)) return { from: "Noyau", kind: "incident", text: text.replace(INCIDENT, "").trim() || text };
  if (MISSION_CYCLE.test(text)) return { from: "Mission", kind: "incident", text: text.replace(MISSION_CYCLE, "").trim() || text };
  if (NOTICE.test(text)) return { from: "Noyau", kind: "notice", text: text.replace(NOTICE, "").trim() || text };
  const delegate = parseDelegate(text);
  if (delegate.delegated) return { from: null, kind: "founder", delegated: true, text: delegate.text };
  if (SKIPPED_USER.test(text)) return null;
  if (creator?.prompt && creator.prompt.length >= 12 && text.startsWith(creator.prompt.slice(0, 40))) return { from: creator.name, kind: "agent", text };
  return { from: null, kind: "founder", text };
}

function blockText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((block) => block && (block.type === "text" || block.type === "input_text" || block.type === "output_text")).map((block) => block.text || "").join("\n");
}

// Byte markers one of which every line parseTranscriptLine keeps must contain. Engines write compact JSON;
// readConversationTail re-reads unfiltered if a filtered read finds nothing, so a format change degrades to slow, not empty.
// Tool results and tool calls are ~99% of a transcript's bytes and carry none: they are skipped undecoded.
const CLAUDE_MARKERS = ["[noyau-message ", '"type":"text"', '"content":"', '"queued_command"', '"thinkingDisplay":"updates"'];
const MESSAGE_MARKERS = {
  claude: CLAUDE_MARKERS,
  "claude-design": CLAUDE_MARKERS,
  codex: ["[noyau-message ", '"type":"message"', '"send_message_to_user_async"'],
  antigravity: ['"USER_INPUT"', '"PLANNER_RESPONSE"'],
};
const markerBuffers = Object.fromEntries(Object.entries(MESSAGE_MARKERS).map(([key, list]) => [key, list.map((marker) => Buffer.from(marker))]));

// Cheap test on the raw line (Buffer or string): false means parseTranscriptLine would return null.
export function mayHoldMessage(line, assistant) {
  const markers = typeof line === "string" ? MESSAGE_MARKERS[assistant] : markerBuffers[assistant];
  if (!markers) return true;
  for (const marker of markers) if (line.includes(marker)) return true;
  return false;
}

// What the person or another agent said while Claude was working: written only as an attachment. null: not such an entry.
export function queuedPrompt(entry) {
  const queued = entry.type === "attachment" ? entry.attachment : null;
  if (queued?.type !== "queued_command" || (queued.commandMode && queued.commandMode !== "prompt") || (queued.origin?.kind && queued.origin.kind !== "human")) return null;
  return blockText(queued.prompt);
}

// One transcript line -> neutral event { role, text, at, final }.
export function parseTranscriptLine(line, assistant) {
  const entry = parseEntry(line, assistant);
  return entry?.role === "user" && isWakeLine(entry.text) ? null : entry;
}

function parseEntry(line, assistant) {
  if (!line || (!line.includes("noyau-message ") && !line.includes('"user"') && !line.includes('"assistant"') && !line.includes('"queued_command"') && !line.includes('"USER_INPUT"') && !line.includes('"PLANNER_RESPONSE"') && !line.includes('"send_message_to_user_async"'))) return null;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  // Antigravity dates its steps with created_at; without it its markers had no place in the thread.
  const at = Date.parse(entry.timestamp || entry.payload?.timestamp || entry.created_at || "") || null;
  // Messages between agents that were read, not typed: they show as their authors'.
  const boxed = joinedMessages(entry);
  if (boxed.length) return { role: "user", text: boxed.map((message) => message.text).join("\n\n"), at, final: null, boxed };
  if (assistant === "codex") {
    const payload = entry.payload || entry;
    if (payload.type === "function_call" && payload.name === "send_message_to_user_async") {
      let args = {};
      try { args = typeof payload.arguments === "string" ? JSON.parse(payload.arguments) : (payload.arguments || {}); } catch { args = {}; }
      const text = String(args?.message || args?.text || "").trim();
      // Mid-turn direct message to the user: always show immediately, never hide in zen or wait for turn end.
      return text ? { role: "assistant", text, at, final: true } : null;
    }
    if (payload.type !== "message" || !["user", "assistant"].includes(payload.role)) return null;
    const text = blockText(payload.content);
    return text.trim() ? { role: payload.role, text, at, final: payload.role === "assistant" && payload.phase === "final_answer" ? true : null } : null;
  }
  if (assistant === "antigravity") {
    if (entry.type === "USER_INPUT") {
      const text = String(entry.content || "").match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i)?.[1] || entry.content;
      return text ? { role: "user", text: String(text), at, final: null } : null;
    }
    if (entry.type === "PLANNER_RESPONSE" && entry.source === "MODEL" && entry.content) return { role: "assistant", text: String(entry.content), at, final: null };
    return null;
  }
  // A message sent while the agent works is only written in this form.
  if (entry.type === "attachment") {
    const text = queuedPrompt(entry);
    return text?.trim() ? { role: "user", text, at, final: null } : null;
  }
  if (!["user", "assistant"].includes(entry.type) || entry.isMeta || entry.isSidechain || entry.isCompactSummary) return null;
  // thinkingDisplay "updates": Claude Code shows these thinking blocks to the user as progress messages ("· summary").
  const updates = entry.type === "assistant" && entry.thinkingDisplay === "updates" && Array.isArray(entry.message?.content);
  const text = updates
    ? entry.message.content.map((block) => (block?.type === "thinking" ? block.thinking : block?.type === "text" ? block.text : "") || "").filter((part) => part.trim()).join("\n\n")
    : blockText(entry.message?.content);
  if (!text.trim()) return null;
  return { role: entry.type, text, at, final: entry.type === "assistant" ? endsTurn(entry.message?.stop_reason) : null };
}

// Every other reason (end_turn, refusal, max_tokens, schema_enforcement_failed...) leaves nothing more to wait for.
const CONTINUES = new Set(["tool_use", "pause_turn"]);
// null: the reason is not written yet.
export const endsTurn = (stopReason) => (stopReason ? !CONTINUES.has(stopReason) : null);

// Keeps requests (founder, agents) and each turn's final reply, not the intermediate work.
// notes: the founder also reads what the agent writes between two actions, as progress messages.
export function conversationEvents(entries, { creator = null, since = 0, working = false, notes = false } = {}) {
  const events = [];
  let pending = null;
  // Given by the hook then printed by the command: one message, shown once.
  const shown = new Set();
  const flush = () => {
    if (pending) events.push({ at: pending.at, direction: "out", kind: "reply", from: null, text: pending.text, final: pending.final === true });
    pending = null;
  };
  for (const entry of entries) {
    if (entry.role === "assistant") {
      if (/^You(?:'|’)ve hit your (?:[\w-]+ )?limit\b/.test(entry.text)) continue;
      if (entry.final === true) {
        if (notes) flush();
        pending = entry;
        flush();
      } else if (notes) {
        flush();
        pending = { ...entry, final: false };
      } else if (entry.final === null) pending = entry;
      continue;
    }
    for (const message of entry.boxed || [entry]) {
      if (entry.boxed && shown.has(message.id)) continue;
      shown.add(message.id);
      let classified = classifyUserText(message.text, creator);
      if (entry.boxed && classified?.kind === "founder") classified = { from: null, kind: "agent", text: classified.text };
      if (!classified) continue;
      flush();
      events.push({ at: entry.at, direction: "in", kind: classified.kind, from: classified.from, text: classified.text, ...(classified.delegated ? { delegated: true } : {}) });
    }
  }
  if (!working || notes) flush();
  return events.filter((event) => !since || (event.at && event.at >= since));
}
