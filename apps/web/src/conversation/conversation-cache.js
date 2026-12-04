// SPDX-License-Identifier: AGPL-3.0-only
const RECAP_STORE = "noyau-recaps-v2";
const RECAP_STORE_MAX = 300;
const STORED_CONVERSATIONS = 12;
const STORED_MESSAGES = 40;
const STORED_CHARACTERS = 400_000;
const MAX_CACHED_MESSAGE_CHARS = 6_000;
const MAX_MEMORY_CONVERSATIONS = 30;
const PERSIST_DEBOUNCE_MS = 400;

export const PENDING_TTL_MS = 30 * 60_000;
export const FEED_PAGE = 20;
export const PROMPT_REDRAW_MS = 6_000;
export const USER_SCROLL_MS = 1_500;
export const STALE_CACHE_MS = 5 * 60_000;
export const RESYNC_SHOWN_MS = 300;
export const FRESH_CACHE_MS = 10 * 60_000;

const ASSISTANT_NAMES = {
  codex: "Codex",
  claude: "Claude",
  "claude-design": "Claude Design",
  antigravity: "Antigravity",
};

export const assistantName = (id) => ASSISTANT_NAMES[id] || id || "";

export const engineLabel = (selection) => {
  const id = String(selection).split(":")[0];
  return id === "codex" ? "Codex" : id === "claude" ? "Claude" : "Antigravity";
};

// Keeps restarts and provider switches at their place in the conversation.
export const stamp = (at) => (typeof at === "number" ? at : Date.parse(at || "") || 0);

// A request whose task is finished must stop spinning, even while the agent moves on to other work.
export const todoClosed = (todo) => ["done", "review"].includes(todo?.status);

// Keeps the same reference when nothing changed so long threads do not re-render on every poll.
export const keepIfSame = (next) => (previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next);

// Non-inline URL: the server answers with an attachment disposition, so the browser saves it under its readable name.
export function downloadUpload(file) {
  const profile = localStorage.getItem("noyau:profile") || "";
  const link = document.createElement("a");
  link.href = `${file.src}?profile=${encodeURIComponent(profile)}`;
  link.download = file.name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}

// Desktop "More tools" sheet: positioned right above and aligned with the composer.
export function toolsAnchor(form) {
  if (!form || typeof window === "undefined" || window.innerWidth < 760) return undefined;
  const box = form.getBoundingClientRect();
  return {
    "--tools-left": `${Math.round(box.left)}px`,
    "--tools-width": `${Math.round(Math.min(box.width, 560))}px`,
    "--tools-bottom": `${Math.round(window.innerHeight - box.top + 8)}px`,
  };
}

function recapKey(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}:${hash}`;
}

function readRecapStore() {
  try { return JSON.parse(localStorage.getItem(RECAP_STORE)) || {}; } catch { return {}; }
}

export function recalledRecap(text) {
  return readRecapStore()[recapKey(text)] || null;
}

export function rememberRecap(text, { title, bullets }) {
  try {
    const entries = Object.entries(readRecapStore()).slice(-(RECAP_STORE_MAX - 1));
    localStorage.setItem(RECAP_STORE, JSON.stringify(Object.fromEntries([...entries, [recapKey(text), { title, bullets }]])));
  } catch { /* private mode or full storage: the server cache still answers */ }
}

export function agentReplyTitle(text, questions = []) {
  if (questions.length) return questions[0];
  const line = String(text || "").split("\n").map((part) => part.replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "").trim()).find(Boolean) || "";
  return line.length > 110 ? `${line.slice(0, 107)}…` : line;
}

// The server answers { pending: true } while the LLM works, so no browser connection stays held.
export async function pollAi(api, url, body, isActive = () => true) {
  for (let delay = 2000; delay <= 16000; delay *= 1.3) {
    const result = await api(url, { method: "POST", body: JSON.stringify(body) });
    if (!result?.pending) return result;
    await new Promise((resolve) => { setTimeout(resolve, delay); });
    if (!isActive()) return null;
  }
  return null;
}

export function mergeContextEvents(messages, events) {
  if (!events.length) return messages;
  const time = (value) => (typeof value === "number" ? value : Date.parse(value) || 0);
  const merged = [...messages];
  for (const event of events) {
    const index = merged.findIndex((message) => time(message.at) > time(event.at));
    merged.splice(index < 0 ? merged.length : index, 0, {
      ...(event.loading ? { contextLoading: event } : { contextEvent: event }),
      stableId: `context-${event.kind}-${event.at}`,
      at: event.at,
    });
  }
  return merged;
}

function conversationStoreKey() {
  try { return `noyau:conversations:${localStorage.getItem("noyau:profile") || "default"}`; } catch { return "noyau:conversations"; }
}

function readStoredConversations() {
  try { return JSON.parse(localStorage.getItem(conversationStoreKey()) || "{}") || {}; } catch { return {}; }
}

// Re-opening a recently read conversation paints its cached messages immediately while the server refresh runs.
export const conversationMemory = new Map(
  Object.entries(readStoredConversations()).sort((a, b) => (a[1]?.savedAt || 0) - (b[1]?.savedAt || 0)),
);

let persistTimer = null;

export function persistConversations() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const entries = [...conversationMemory.entries()].slice(-STORED_CONVERSATIONS).map(([id, value]) => [id, {
      ...value,
      messages: (value.messages || []).slice(-STORED_MESSAGES).map((message) => (
        message.text?.length > MAX_CACHED_MESSAGE_CHARS
          ? { ...message, text: `${message.text.slice(0, MAX_CACHED_MESSAGE_CHARS)}…` }
          : message
      )),
      limit: Math.min(value.limit || STORED_MESSAGES, STORED_MESSAGES),
      pending: (value.pending || []).filter((item) => Date.now() - (item.createdAt || 0) < PENDING_TTL_MS),
    }]);
    // A size cap, not only a count: 12 long threads can exceed the whole iOS WebView quota on their own.
    let serialized = JSON.stringify(Object.fromEntries(entries));
    while (serialized.length > STORED_CHARACTERS && entries.length > 1) {
      entries.shift();
      serialized = JSON.stringify(Object.fromEntries(entries));
    }
    try {
      localStorage.setItem(conversationStoreKey(), serialized);
    } catch {
      try { localStorage.setItem(conversationStoreKey(), JSON.stringify(Object.fromEntries(entries.slice(-4)))); } catch { /* storage full: keep in memory only */ }
    }
  }, PERSIST_DEBOUNCE_MS);
}

export function rememberConversation(id, value) {
  const previous = conversationMemory.get(id);
  conversationMemory.delete(id);
  conversationMemory.set(id, { pending: previous?.pending || [], ...value, savedAt: Date.now() });
  if (conversationMemory.size > MAX_MEMORY_CONVERSATIONS) conversationMemory.delete(conversationMemory.keys().next().value);
  persistConversations();
}

// Messages sent but not yet in the transcript survive view switches and page reloads.
export function rememberPending(id, pending) {
  const previous = conversationMemory.get(id) || { messages: [], total: 0 };
  conversationMemory.set(id, { ...previous, pending, savedAt: previous.savedAt || Date.now() });
  persistConversations();
}

export function keepPending(id, pending) {
  rememberPending(id, pending);
  return pending;
}

export function storedPending(id) {
  return (conversationMemory.get(id)?.pending || []).filter((item) => Date.now() - (item.createdAt || 0) < PENDING_TTL_MS);
}
