// SPDX-License-Identifier: AGPL-3.0-only
// Date arithmetic for the agenda tools (underscore = not discovered). Local server time, like reminders and tasks.
import { nextCronRun } from "../schedule-text.js";
import { isoDate } from "./_helpers.js";

const DAY = 86_400_000;
export const MAX_DAYS = 62;
const EACH_LIMIT = 40;

export const startOf = (day) => new Date(`${day}T00:00:00`).getTime();
export const endOf = (day) => { const date = new Date(`${day}T00:00:00`); date.setDate(date.getDate() + 1); return date.getTime(); };
export const addDays = (day, count) => { const date = new Date(`${day}T00:00:00`); date.setDate(date.getDate() + count); return isoDate(date); };
export const daysBetween = (from, to) => Math.round((startOf(to) - startOf(from)) / DAY);
export const timeOf = (ms) => { const date = new Date(ms); return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`; };
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekdayOf = (day) => WEEKDAYS[new Date(`${day}T00:00:00`).getDay()];

// Moments of an automation inside [fromMs, toMs): its schedule (future only) and what already ran (past only).
export function occurrences(automation, fromMs, toMs, nowMs) {
  const out = [];
  const trigger = automation.trigger || {};
  const futureFrom = Math.max(fromMs, nowMs);
  if (automation.enabled !== false && futureFrom < toMs) {
    if (trigger.type === "cron" && trigger.cron) {
      const horizonDays = Math.ceil((toMs - futureFrom) / DAY) + 1;
      let cursor = futureFrom - 1;
      for (let guard = 0; guard < EACH_LIMIT + 1; guard += 1) {
        const next = nextCronRun(trigger.cron, { from: new Date(cursor), utc: false, horizonDays });
        const at = next ? Date.parse(next) : null;
        if (at === null || at >= toMs) break;
        out.push({ at, state: "scheduled" });
        cursor = at;
      }
    } else if (trigger.type === "every" && trigger.everyMinutes > 0 && automation.nextRunAt) {
      const step = trigger.everyMinutes * 60_000;
      let at = automation.nextRunAt;
      if (at < futureFrom) at += Math.ceil((futureFrom - at) / step) * step;
      for (; at < toMs && out.length <= EACH_LIMIT; at += step) out.push({ at, state: "scheduled" });
    } else if (trigger.type === "once" && trigger.at >= futureFrom && trigger.at < toMs) out.push({ at: trigger.at, state: "scheduled" });
  }
  for (const run of automation.runs || []) if (run.at >= fromMs && run.at < Math.min(toMs, nowMs) && run.status) out.push({ at: run.at, state: run.status === "ok" ? "ran" : "failed" });
  return out.sort((a, b) => a.at - b.at);
}

// The first moment of an automation after nowMs, whatever its trigger.
export function nextOccurrence(automation, nowMs) {
  if (automation.enabled === false) return null;
  const trigger = automation.trigger || {};
  if (trigger.type === "cron" && trigger.cron) { const next = nextCronRun(trigger.cron, { from: new Date(nowMs), utc: false, horizonDays: 370 }); return next ? Date.parse(next) : null; }
  if (trigger.type === "every" || trigger.type === "once") return automation.nextRunAt && automation.nextRunAt > nowMs ? automation.nextRunAt : null;
  return null;
}
export const EACH = EACH_LIMIT;
