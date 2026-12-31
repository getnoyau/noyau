// SPDX-License-Identifier: AGPL-3.0-only
// Pure view logic of the side panel, kept apart so it is tested without a browser.
const STATE_RANK = { waiting: 0, working: 1, limited: 2, available: 3 };
const STATE_LABELS = { waiting: "Waiting for you", working: "Working", limited: "Limit reached", available: "Available" };

export function agentState(session) {
  const status = session?.agentStatus || {};
  const state = STATE_LABELS[status.state] ? status.state : "available";
  return { state, label: status.hibernated ? "Asleep" : STATE_LABELS[state] };
}

export const agentName = (session) => String(session?.name || session?.assistant || "Agent");

export function sortAgents(sessions = []) {
  return sessions
    .filter((session) => session && session.id && session.assistant !== "shell")
    .sort((a, b) => STATE_RANK[agentState(a).state] - STATE_RANK[agentState(b).state] || agentName(a).localeCompare(agentName(b)));
}

// What needs the user: an open terminal question first, then questions and plans left in a reply.
export function waitingItems(items = []) {
  return items.filter((item) => item && ["prompt", "question", "plan"].includes(item.kind) && item.canEdit !== false);
}

// Options answerable with one click; a free-text option needs the chat, and so does a permission known only in part.
export const oneClickOptions = (prompt) => (prompt?.asked?.isShortened ? [] : prompt?.options || []).filter((option) => !option.freeText && !prompt.multi);

export function visibleMessages(messages = [], limit = 40) {
  return messages
    .filter((message) => message && ["user", "assistant"].includes(message.role) && String(message.text || "").trim())
    .slice(-limit)
    .map((message) => ({ role: message.role, text: String(message.text).trim(), at: message.at || null }));
}

const ENGINE_LABELS = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", opencode: "OpenCode", antigravity: "Antigravity" };
export const engineLabel = (id) => ENGINE_LABELS[id] || String(id || "");

export function installedEngines(assistants = {}) {
  // A fixed order, Claude Code first, whatever order the server lists them in.
  return Object.entries(ENGINE_LABELS).filter(([id]) => assistants[id]).map(([id, label]) => ({ id, label }));
}

export function defaultAgentName(page) {
  const base = String(page?.title || "").replace(/\s+/g, " ").trim() || (page?.url ? new URL(page.url).hostname : "");
  return (base || "Browser task").slice(0, 48);
}

export function formatBytes(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

/** What a permission is about: the exact command or the terminal's text, then the agent's own words, marked as such. */
export function questionText(prompt) {
  const asked = prompt?.asked;
  if (!asked) return prompt?.question || "";
  return [asked.text, asked.purpose && `In the agent's words: ${asked.purpose}`, asked.isShortened && "Only a part is known here. Read the rest in Noyau before you answer."].filter(Boolean).join("\n\n");
}
