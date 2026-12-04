// SPDX-License-Identifier: AGPL-3.0-only
// Plain-language schedule builder <-> cron expression, so most people never see cron.
export const FREQUENCIES = ["daily", "weekdays", "weekly", "monthly", "hourly"];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const INTERVAL_UNITS = [["minutes", 1], ["hours", 60], ["days", 1440]];

const pad = (value) => String(value).padStart(2, "0");
const int = (text, min, max) => (/^\d{1,2}$/.test(text) && Number(text) >= min && Number(text) <= max ? Number(text) : null);

export function scheduleToCron({ frequency, time = "09:00", days = [1], monthDay = 1, minute = 0 }) {
  const [hour, min] = String(time).split(":").map(Number);
  const at = `${min || 0} ${hour || 0}`;
  if (frequency === "hourly") return `${Number(minute) || 0} * * * *`;
  if (frequency === "weekdays") return `${at} * * 1-5`;
  if (frequency === "weekly") return `${at} * * ${[...new Set(days)].sort((a, b) => WEEK_ORDER.indexOf(a) - WEEK_ORDER.indexOf(b)).join(",") || "1"}`;
  if (frequency === "monthly") return `${at} ${Math.min(28, Math.max(1, Number(monthDay) || 1))} * *`;
  return `${at} * * *`;
}

// Returns null when the expression has no plain-language equivalent (then only the advanced field edits it).
export function cronToSchedule(cron) {
  const parts = String(cron || "").trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [m, h, dom, month, dow] = parts;
  const minute = int(m, 0, 59);
  if (minute === null || month !== "*") return null;
  if (h === "*" && dom === "*" && dow === "*") return { frequency: "hourly", minute, time: "09:00", days: [1], monthDay: 1 };
  const hour = int(h, 0, 23);
  if (hour === null) return null;
  const base = { time: `${pad(hour)}:${pad(minute)}`, days: [1], monthDay: 1, minute: 0 };
  if (dom === "*" && dow === "*") return { ...base, frequency: "daily" };
  if (dom === "*" && dow === "1-5") return { ...base, frequency: "weekdays" };
  if (dom === "*" && /^[0-6](,[0-6])*$/.test(dow)) return { ...base, frequency: "weekly", days: [...new Set(dow.split(",").map(Number))] };
  const day = int(dom, 1, 28);
  if (day !== null && dow === "*") return { ...base, frequency: "monthly", monthDay: day };
  return null;
}

export function splitInterval(minutes) {
  const value = Number(minutes) || 60;
  if (value % 1440 === 0) return { amount: value / 1440, unit: "days" };
  if (value % 60 === 0) return { amount: value / 60, unit: "hours" };
  return { amount: value, unit: "minutes" };
}

export function joinInterval(amount, unit) {
  const factor = INTERVAL_UNITS.find(([id]) => id === unit)?.[1] || 1;
  return Math.round((Number(amount) || 0) * factor);
}
