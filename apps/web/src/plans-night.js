// SPDX-License-Identifier: AGPL-3.0-only
// Time maths of a plan for the Plans view: dependency stages and the overnight strip. Pure, no DOM.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Expected length of a part that has not run yet, when no part of the plan has finished to measure from.
const DEFAULT_PART_MS = 75 * MINUTE;
const RUNNING = new Set(["running", "review"]);

const minutesOf = (value) => { const [hours, minutes] = String(value).split(":").map(Number); return (hours || 0) * 60 + (minutes || 0); };
const time = (value) => (typeof value === "string" ? Date.parse(value) : value) || null;

// Stage of each part: 0 for parts with no dependency, else one after its latest dependency.
export function partStages(parts) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const memo = new Map();
  const stage = (part, path) => {
    if (memo.has(part.id)) return memo.get(part.id);
    if (path.has(part.id)) return 0;
    path.add(part.id);
    const value = (part.dependsOn || []).reduce((max, id) => (byId.has(id) ? Math.max(max, stage(byId.get(id), path) + 1) : max), 0);
    path.delete(part.id);
    memo.set(part.id, value);
    return value;
  };
  return parts.map((part) => stage(part, new Set()));
}

// Parts grouped by stage, in plan order inside each stage: [[{ part, index }], ...].
export function groupStages(parts) {
  const stages = partStages(parts);
  const groups = [];
  parts.forEach((part, index) => { (groups[stages[index]] ||= []).push({ part, index }); });
  return groups.filter(Boolean);
}

const startedAt = (plan) => {
  const starts = plan.parts.map((part) => time(part.startedAt)).filter(Boolean);
  return time(plan.windowOpenedAt) || time(plan.lastLaunchAt) || (starts.length ? Math.max(...starts) : null);
};

// The window the plan runs in now, last ran in, or waits for: { start, end } in ms, or null without a time window.
export function nightWindow(plan, now) {
  const { schedule } = plan;
  if (schedule?.mode !== "window" || !schedule.start || !schedule.end) return null;
  const from = minutesOf(schedule.start);
  const length = ((((minutesOf(schedule.end) - from) % 1440) + 1440) % 1440 || 1440) * MINUTE;
  const ran = startedAt(plan);
  const anchor = plan.state === "waiting" && plan.resumeAt ? time(plan.resumeAt) : ran || now;
  const day = new Date(anchor);
  day.setHours(Math.floor(from / 60), from % 60, 0, 0);
  let start = day.getTime();
  if (start > anchor) start -= DAY;
  // Never run and the last window is over: show the next one.
  if (!ran && anchor >= start + length) start += DAY;
  return { start, end: start + length };
}

// Where each part sits on the strip: what ran (start to finish, or to now) and, for parts still to come, an estimate.
export function partSlots(plan, night, now) {
  if (!night) return [];
  const clamp = (value) => Math.min(night.end, Math.max(night.start, value));
  const runs = plan.parts.map((part) => {
    const from = time(part.startedAt);
    if (!from || from >= night.end || part.state === "pending") return null;
    const to = time(part.finishedAt) || (RUNNING.has(part.state) ? Math.max(from, now) : from + DEFAULT_PART_MS);
    return to <= night.start ? null : { from: clamp(from), to: clamp(to) };
  });
  const finished = runs.filter((run, index) => run && time(plan.parts[index].finishedAt));
  const typical = finished.length ? finished.reduce((sum, run) => sum + run.to - run.from, 0) / finished.length : DEFAULT_PART_MS;
  const byId = new Map(plan.parts.map((part, index) => [part.id, index]));
  const ends = new Map();
  const endOf = (index, path = new Set()) => {
    if (ends.has(index)) return ends.get(index);
    if (path.has(index)) return now;
    path.add(index);
    const part = plan.parts[index];
    let value;
    if (runs[index]) value = RUNNING.has(part.state) ? Math.max(runs[index].to, now) : runs[index].to;
    else if (part.state !== "pending") value = now;
    else {
      const after = (part.dependsOn || []).filter((id) => byId.has(id)).map((id) => endOf(byId.get(id), path));
      value = Math.max(night.start, now, ...after) + typical;
    }
    ends.set(index, value);
    return value;
  };
  return plan.parts.map((part, index) => {
    if (runs[index]) return { id: part.id, index, state: part.state, ...runs[index], planned: false };
    if (part.state !== "pending") return null;
    const to = endOf(index);
    const from = to - typical;
    if (from >= night.end) return null;
    return { id: part.id, index, state: part.state, from: clamp(from), to: clamp(to), planned: true };
  }).filter((slot) => slot && slot.to > slot.from);
}

// Rows so that overlapping slots never share one: each slot gets a `lane`.
export function laneSlots(slots) {
  const lanes = [];
  return [...slots].sort((a, b) => a.from - b.from).map((slot) => {
    let lane = lanes.findIndex((end) => end <= slot.from);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = slot.to;
    return { ...slot, lane };
  });
}

// Quota pauses that fall inside the window, as { from, to } in ms.
export function pauseBands(plan, night, now) {
  if (!night) return [];
  return (plan.pauses || []).map((pause) => {
    const from = time(pause.at);
    const to = time(pause.resumeAt) || Math.max(from, now);
    return { from: Math.max(night.start, from), to: Math.min(night.end, to), reason: pause.reason };
  }).filter((band) => band.from && band.to > band.from);
}

// Hours to mark on the strip, from the start of the window to its end.
export function hourTicks(night) {
  if (!night) return [];
  const ticks = [];
  const first = new Date(night.start);
  if (first.getMinutes() || first.getSeconds()) first.setHours(first.getHours() + 1, 0, 0, 0);
  for (let at = first.getTime(); at <= night.end; at += HOUR) ticks.push(at);
  return ticks;
}

export const fraction = (night, at) => Math.min(1, Math.max(0, (at - night.start) / (night.end - night.start)));
