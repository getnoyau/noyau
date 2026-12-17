// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";
import { relativeToNow } from "../relative-date.js";

const CADENCE_HOURS = [24, 168];
const HELD_LABELS = {
  measure: () => tr("manager.heldMeasure"),
  quota: () => tr("manager.heldQuota"),
  busy: () => tr("manager.heldBusy"),
  founder: () => tr("manager.heldFounder"),
  hourly: () => tr("manager.heldHourly"),
};
const NEAR_CAP_RATIO = 0.75;

export const cadenceName = (hours) => (hours === 24 ? tr("common.everyDay") : hours === 168 ? tr("common.everyWeek") : tr("manager.everyHours", hours));

export function cadenceOptions(current) {
  const hours = !current || CADENCE_HOURS.includes(current) ? CADENCE_HOURS : [...CADENCE_HOURS, current];
  return hours.map((value) => ({ value, label: cadenceName(value) }));
}

// The manager's state in one line. A review whose time has come says what it waits for: a past date is never shown as the next one.
export function managerStatus({ isGivenUp = false, isPaused = false, isRunning = false, isRequested = false, isCapped = false, capResetsAt = null, heldReason = null, nextReviewAt = null }, now = Date.now()) {
  if (isGivenUp) return { tone: "bad", label: tr("manager.givenUp") };
  if (isPaused) return { tone: "off", label: tr("common.paused") };
  if (isRunning) return { tone: "live", label: tr("manager.reviewing") };
  if (isCapped || heldReason === "budget") return { tone: "warn", label: Date.parse(capResetsAt) > now ? tr("manager.cappedUntil", relativeToNow(capResetsAt, now)) : tr("manager.capped") };
  const nextAt = Date.parse(nextReviewAt);
  if (!isRequested && nextAt > now) return { tone: "ok", label: tr("manager.nextReview", relativeToNow(nextReviewAt, now)), at: nextReviewAt };
  if (HELD_LABELS[heldReason]) return { tone: "warn", label: HELD_LABELS[heldReason]() };
  return { tone: "ok", label: tr("manager.startingSoon") };
}

export function autonomyStatus(autonomy, now) {
  const { mission } = autonomy;
  const { budgetState } = mission;
  return managerStatus({
    isGivenUp: autonomy.keepAliveExhausted, isPaused: autonomy.paused, isRunning: mission.running, isRequested: mission.requested,
    isCapped: budgetState?.status === "capped", capResetsAt: budgetState?.resetsAt, heldReason: mission.held?.reason, nextReviewAt: mission.nextCycleAt,
  }, now);
}

// fillPercent and level are null while the use cannot be measured: the meter then shows a dash, never a guessed number.
export function budgetReading(budget) {
  if (budget?.status !== "ok") return { percent: null, cap: budget?.cap, fillPercent: null, level: null };
  const ratio = budget.cap > 0 ? budget.percent / budget.cap : 1;
  return { percent: budget.percent, cap: budget.cap, fillPercent: Math.min(100, ratio * 100), level: ratio >= 1 ? "over" : ratio >= NEAR_CAP_RATIO ? "near" : "ok" };
}

const plainText = (text) => String(text || "").replace(/[*_`]+/g, "");

// The conversation's message that holds a review's findings; null when it is not loaded.
export function reviewMessageId(messages, findings) {
  const title = findings?.[0];
  if (!title) return null;
  return messages.findLast((message) => message.direction === "out" && plainText(message.text).includes(title))?.stableId ?? null;
}
