// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { DEFAULT_SNOOZE_PRESETS } from "../../../../packages/shared/snooze-time.js";

// Light bridge between the sidebar (drawn by the shell) and the thread host mounted once in the app.
export const THREAD_MENU_EVENT = "noyau:thread-menu";
export const THREAD_ACTION_EVENT = "noyau:thread-action";

export function openThreadMenu(session, event) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  const rect = event?.currentTarget?.getBoundingClientRect?.();
  const point = event?.type === "contextmenu" || !rect ? { x: event?.clientX || 0, y: event?.clientY || 0 } : { x: rect.right, y: rect.bottom + 4 };
  window.dispatchEvent(new CustomEvent(THREAD_MENU_EVENT, { detail: { session, ...point } }));
}

// sessions: one thread or several (dragged range); action: { type, until?, mode?, rank? }.
export function runThreadAction(sessions, action) {
  window.dispatchEvent(new CustomEvent(THREAD_ACTION_EVENT, { detail: { sessions: [].concat(sessions).filter(Boolean), action } }));
}

let settings = { autoSettleDays: 7, snoozePresets: DEFAULT_SNOOZE_PRESETS, workingSection: true };
const listeners = new Set();
export function setThreadSettings(next) {
  settings = { ...settings, ...next };
  listeners.forEach((listener) => listener());
}
export function getThreadSettings() { return settings; }
export function useThreadSettings() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, getThreadSettings, getThreadSettings);
}

// Reference pastable into any composer: becomes an agent chip (see packages/shared/draft-chips.js).
export function threadReference(session) {
  return `@${String(session.name || "agent").trim().replace(/\s+/g, "-")} (agent Noyau : ${session.agentId || session.id})`;
}
export function threadLink(session, origin = location.origin) {
  return `${origin}/?session=${encodeURIComponent(session.id)}`;
}

export const THREAD_TOAST_EVENT = "noyau:thread-toast";
export function showThreadToast(message, tone = "info") {
  window.dispatchEvent(new CustomEvent(THREAD_TOAST_EVENT, { detail: { message, tone } }));
}
