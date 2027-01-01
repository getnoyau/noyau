// SPDX-License-Identifier: AGPL-3.0-only
import { bestProviderQuota } from "../app/quotas.js";
import { sessionState } from "./relative-time.js";
import { workedTime } from "../../../../packages/shared/thread-lanes.js";

const ENGINES = ["claude", "codex", "antigravity"];
const ASKS = new Set(["prompt", "plan", "question"]);
export const DONE_WINDOW_MS = 5 * 60_000;

// What a new agent can still use on each engine: its best account. An engine off or not read yet is left out.
export function engineQuotas(quotas, assistants) {
  if (!quotas) return [];
  return ENGINES.filter((id) => assistants?.[id] !== false).flatMap((id) => {
    const value = bestProviderQuota(quotas, id)?.percent;
    const percent = value == null ? NaN : Number(value);
    return Number.isFinite(percent) ? [{ id, percent: Math.max(0, Math.min(100, Math.round(percent))) }] : [];
  });
}

// Approvals and questions, latest first. The inbox is read every 20 s: an agent back at work, or on screen, is left out at once.
export function waitingAsks(needs, sessions, activeId) {
  const states = new Map(sessions.map((session) => [session.id, sessionState(session)]));
  return needs.filter(({ source, item }) => source === "agent" && ASKS.has(item.kind) && item.sessionId !== activeId && states.has(item.sessionId) && states.get(item.sessionId) !== "working")
    .map(({ item }) => item)
    .sort((a, b) => (Date.parse(b.at || "") || 0) - (Date.parse(a.at || "") || 0));
}

// "Done just now": idle, with activity in the last minutes.
export const isJustDone = (session, now) => sessionState(session) === "available" && now - workedTime(session) < DONE_WINDOW_MS;
