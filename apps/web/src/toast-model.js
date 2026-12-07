// SPDX-License-Identifier: AGPL-3.0-only
// What a toast says: event kind, tone, facts and actions, independent of React.

export const TOAST_EVENTS = ["done", "approval", "question", "error", "quota", "reminder", "share", "info"];

// Status colour of each event, as a design token.
export const EVENT_TONE = {
  done: "var(--ny-state-available)",
  approval: "var(--ny-state-waiting)",
  question: "var(--ny-state-waiting)",
  error: "var(--ny-state-error)",
  quota: "var(--ny-state-limited)",
  reminder: "var(--blue, var(--ny-accent))",
  share: "var(--blue, var(--ny-accent))",
  info: "var(--ny-accent)",
};

// Auto-dismiss: a request waits longer than news.
export const TOAST_MS = { approval: 20_000, question: 16_000, error: 14_000, quota: 14_000, default: 9_000 };
export const SNOOZE_MS = 10 * 60_000;

const LIMITED = new Set(["limited", "exhausted"]);

export function sessionIdOf(item) {
  if (item.target?.kind === "session") return item.target.id || null;
  try { return new URL(item.url || "", "http://noyau.local").searchParams.get("session"); } catch { return null; }
}

export function toastEvent(item) {
  if (item.kind === "agent" || item.kind === "quota") {
    const state = item.target?.state;
    if (item.kind === "quota" || LIMITED.has(state)) return "quota";
    if (state === "waiting") return item.target?.ask === "approval" ? "approval" : "question";
    if (state === "error" || state === "failed") return "error";
    return "done";
  }
  if (item.kind === "reminder") return "reminder";
  if (item.kind === "share") return "share";
  return "info";
}

// Event label: developer wording, or plain words for the other profiles.
const LABEL_KEYS = {
  done: ["toast.done", "toast.donePlain"],
  approval: ["toast.approval", "toast.approvalPlain"],
  question: ["toast.question", "toast.questionPlain"],
  error: ["toast.error", "toast.errorPlain"],
  quota: ["toast.quota", "toast.quotaPlain"],
  reminder: ["notification.reminder", "notification.reminder"],
  share: ["toast.share", "toast.share"],
  info: ["toast.info", "toast.info"],
};
export const eventLabelKey = (event, technical = true) => (LABEL_KEYS[event] || LABEL_KEYS.info)[technical ? 0 : 1];

const TESTS_PASSED = /(\d[\d\s.,]*)\s*(?:tests?|specs?|checks?)\s*(?:passed|passing|pass|green|ok|réussis|au vert|bestanden|superad[oa]s)/iu;
const TESTS_FAILED = /(\d[\d\s.,]*)\s*(?:tests?|specs?)\s*(?:failed|failing|échou[ée]s?|fehlgeschlagen|fallid[oa]s)/iu;
// Test result stated in the agent's last message, when it gives a count.
export function testsFact(text) {
  const failed = TESTS_FAILED.exec(String(text || ""));
  if (failed) return { passed: false, count: Number(failed[1].replace(/\D/g, "")) };
  const passed = TESTS_PASSED.exec(String(text || ""));
  return passed ? { passed: true, count: Number(passed[1].replace(/\D/g, "")) } : null;
}

// Turn length from the "working since" the list showed, when it is plausible.
export function turnDuration(workingSince, endedAt) {
  if (!Number.isFinite(workingSince) || !Number.isFinite(endedAt)) return null;
  const ms = endedAt - workingSince;
  return ms >= 5_000 && ms <= 12 * 3_600_000 ? ms : null;
}

export function durationText(ms, locale = "en") {
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.round(ms / 60_000);
  const unit = (value, name) => new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "narrow" }).format(value);
  if (ms < 60_000) return unit(Math.max(1, Math.round(ms / 1000)), "second");
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${unit(hours, "hour")} ${unit(rest, "minute")}` : unit(hours, "hour");
}

// Toasts of one agent stack in one card, newest first; groups are ordered by their newest toast.
export function groupToasts(toasts) {
  const groups = new Map();
  for (const toast of toasts) {
    const key = toast.sessionId || toast.item.id;
    const group = groups.get(key) || { key, sessionId: toast.sessionId, toasts: [] };
    group.toasts.push(toast);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.toasts.sort((a, b) => b.item.at - a.item.at);
  return [...groups.values()].sort((a, b) => b.toasts[0].item.at - a.toasts[0].item.at);
}

// Answer buttons for a permission prompt: the first "accept" and the first "reject" option.
export function approvalChoices(card) {
  if (!card || card.kind !== "approval") return null;
  const approve = card.options.find((option) => option.tone === "accept");
  const deny = card.options.find((option) => option.tone === "reject") || card.options.find((option) => /\bno\b|non|nein/i.test(option.label));
  return approve && deny ? { approve, deny } : null;
}
