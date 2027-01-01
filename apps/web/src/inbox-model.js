// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "./i18n.js";

// The inbox: what needs the founder first (live agent states, then alerts), then a short list of recent results.

// Agent states read live from /api/inbox; a plain reply is a result, not something to handle.
export const AGENT_ASKS = {
  prompt: { label: "inbox.waitingForYou", icon: "alert" },
  plan: { label: "inbox.planToApprove", icon: "list" },
  question: { label: "inbox.asksYou", icon: "chat" },
  limit: { label: "inbox.limitReached", icon: "lock" },
};
// What the agent asks, or that it waits when nobody knows for what.
export const askText = (item) => (item.isUnknown ? tr("api.waitingAnswer") : item.text);
export const RECENT_LIMIT = 20;

export const agentKey = (item) => `${item.sessionId}|${item.kind}|${item.ask || item.at || ""}`;

const DISMISSED_KEY = "noyau:inbox-dismissed";
export function readDismissed() { try { return JSON.parse(localStorage.getItem(DISMISSED_KEY) || "{}"); } catch { return {}; } }
// A stale ask cleared by hand stays hidden; the agent's next ask has a new key and shows again.
export function dismissInboxItem(items) {
  const dismissed = readDismissed();
  for (const item of Array.isArray(items) ? items : [items]) dismissed[agentKey(item)] = 1;
  try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(Object.fromEntries(Object.entries(dismissed).slice(-300)))); } catch {}
  window.dispatchEvent(new Event("noyau:inbox-seen"));
}
// A state has no date: once it is over, asking the very same thing again is a new request. Call it with each list read.
const STATE_KEY = /\|(?:prompt|limit)\|/;
export function forgetEnded(items) {
  const dismissed = readDismissed();
  const open = new Set(items.map(agentKey));
  const kept = Object.entries(dismissed).filter(([key]) => open.has(key) || !STATE_KEY.test(key));
  if (kept.length === Object.keys(dismissed).length) return;
  try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(Object.fromEntries(kept))); } catch {}
}
// The agent whose live state replaces this entry; a project review is news of its own and stays until it is opened.
export const supersededBy = (item) => (item.target?.kind === "session" && item.target.state !== "review" ? item.target.id : null);
// Entries written before levels existed: agent news was a result, anything else asked for a look.
export const levelOf = (item) => item.level || (item.kind === "agent" || item.kind === "share" ? "info" : "action");

// agents: /api/inbox items; feed: /api/notifications/feed items; dismissed: agent keys the founder cleared by hand.
export function inboxSections({ agents = [], feed = [], dismissed = {} } = {}) {
  const asking = agents.filter((item) => AGENT_ASKS[item.kind] && !dismissed[agentKey(item)]);
  const waiting = new Set(asking.map((item) => item.sessionId));
  // An agent's own entry is superseded by its live state: shown once while it waits, a past event once it moved on.
  const pending = (item) => !item.readAt && levelOf(item) !== "info" && !supersededBy(item);
  const needs = [
    ...asking.map((item) => ({ source: "agent", key: `agent-${agentKey(item)}`, item })),
    ...feed.filter(pending).map((item) => ({ source: "feed", key: item.id, item })),
  ];
  const recent = feed
    .filter((item) => !pending(item) && !waiting.has(supersededBy(item)))
    .slice(0, RECENT_LIMIT)
    .map((item) => ({ source: "feed", key: item.id, item }));
  return { needs, recent, unreadRecent: recent.filter((entry) => !entry.item.readAt).length };
}
