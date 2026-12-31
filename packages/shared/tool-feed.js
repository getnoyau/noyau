// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Places tool calls in the conversation thread and applies the chosen display level.
export const DISPLAY_LEVELS = ["all", "failed", "zen"];

const time = (value) => (typeof value === "number" ? value : Date.parse(value || "") || 0);
const ACTIVE = new Set(["running", "error", "interrupted", "background"]);

// Hide successful: a call stays visible while it runs or if it failed.
export function visibleCalls(calls, level) {
  if (level === "zen") return [];
  if (level === "failed") return calls.filter((call) => ACTIVE.has(call.status));
  return calls;
}

// Zen: only requests and final answers remain; intermediate notes disappear,
// except pinned ones and in the turn still without a final answer, where a note may be a question to the user.
export function visibleMessages(feed, level) {
  if (level !== "zen") return feed;
  const isNote = (item) => item.direction === "out" && item.final === false && !item.toolGroup && !item.pinId;
  const lastRequest = feed.findLastIndex((item) => item.direction === "in" && !item.toolGroup && !item.queuedItem && !item.pending);
  const answered = feed.some((item, index) => index > lastRequest && item.direction === "out" && item.final !== false && !item.toolGroup && !item.pending);
  return feed.filter((item, index) => !isNote(item) || (!answered && index > lastRequest));
}

// Consecutive calls (no message between them) form a group, placed after messages of the same date.
export function mergeToolGroups(feed, calls) {
  if (!calls?.length) return feed;
  const ordered = [...calls].sort((a, b) => time(a.at) - time(b.at));
  const out = [];
  let cursor = 0;
  let group = null;
  const flush = () => { if (group) { out.push({ toolGroup: group, stableId: `tools-${group[0].id}`, at: group[0].at }); group = null; } };
  for (const item of feed) {
    // Local items (queue, send in progress): always after the calls already received.
    const local = item.queuedItem || item.pending;
    while (cursor < ordered.length && (local || (ordered[cursor].at && time(ordered[cursor].at) < time(item.at)))) {
      (group ||= []).push(ordered[cursor]);
      cursor += 1;
    }
    flush();
    out.push(item);
  }
  const rest = ordered.slice(cursor);
  if (rest.length) {
    // The remaining calls follow the last received message, before local items.
    const firstLocal = out.findIndex((item) => item.queuedItem || item.pending);
    const entry = { toolGroup: rest, stableId: `tools-${rest[0].id}`, at: rest[0].at };
    if (firstLocal < 0) out.push(entry); else out.splice(firstLocal, 0, entry);
  }
  return out;
}

const compact = (text) => String(text || "").replace(/\s+/g, "");

/** The call an open question is about: the one it names, else the only one running. Null when nothing says which. */
export function callAskedAbout(calls, prompt) {
  if (!prompt) return null;
  const running = (calls || []).filter((call) => call.status === "running");
  const question = compact(prompt.question);
  const named = running
    .map((call) => ({ call, title: compact(call.title).replace(/(…|\.\.\.)$/, "") }))
    .filter(({ title }) => title.length > 1 && question.includes(title))
    .sort((a, b) => b.title.length - a.title.length);
  return named[0]?.call || (running.length === 1 ? running[0] : null);
}

const KIND_ORDER = ["command", "edit", "write", "read", "search", "web", "browser", "google", "agent", "mcp", "todo", "other"];

// Group summary: number of calls per kind, distinct modified files, failures.
export function summarizeGroup(calls) {
  const counts = {};
  const files = new Set();
  let failed = 0; let running = 0; let background = 0;
  for (const call of calls) {
    if (call.kind === "edit" || call.kind === "write") for (const change of call.changes?.length ? call.changes : [{ path: call.detail || call.title }]) files.add(change.path);
    else counts[call.kind] = (counts[call.kind] || 0) + 1;
    if (call.status === "error" || call.status === "interrupted") failed += 1;
    if (call.status === "running") running += 1;
    if (call.status === "background") background += 1;
  }
  const parts = KIND_ORDER.filter((kind) => counts[kind]).map((kind) => ({ kind, count: counts[kind] }));
  if (files.size) parts.splice(Math.min(1, parts.length), 0, { kind: "edit", count: files.size });
  return { parts, failed, running, background, total: calls.length };
}
