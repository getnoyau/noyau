// SPDX-License-Identifier: AGPL-3.0-only
// Overnight series: when each ready part may start, given the time window and the quota left per engine.
import { antigravityFamily, usesGemini } from "../../packages/shared/antigravity-family.js";
import { quotaConfirmed, quotaWindows } from "../../packages/shared/quota-fallback.js";
import { readyParts } from "./orchestrator-plan.js";

export const QUOTA_ENGINES = ["claude", "codex", "antigravity"];
const ACCOUNTS = { claude: "claudeAccounts", codex: "codexAccounts" };
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MINUTE = 60_000;
export const PACING = {
  reservePercent: 10,
  // A part is given about this much of an engine's quota; with less per part left, launches are spread over the window.
  sharePercent: 15,
  unknownRetryMs: 30 * MINUTE,
  maxParallel: 4,
};

export const validClock = (value) => HHMM.test(String(value || ""));

function at(day, clock) {
  const [hours, minutes] = clock.split(":").map(Number);
  const date = new Date(day);
  date.setHours(hours, minutes, 0, 0);
  return date.getTime();
}

// The window that holds `now`, or the next one. Local server time; an end before the start crosses midnight.
export function windowBounds({ start, end }, now) {
  const today = new Date(now);
  const crosses = start >= end;
  for (const offset of [-1, 0, 1]) {
    const day = new Date(today);
    day.setDate(day.getDate() + offset);
    const startAt = at(day, start);
    const endDay = new Date(day);
    if (crosses) endDay.setDate(endDay.getDate() + 1);
    const endAt = at(endDay, end);
    if (now < endAt) return { startAt, endAt, open: now >= startAt };
  }
  return null;
}

const lowest = (quota) => Math.min(...quotaWindows(quota).map((window) => Number(window.remainingPercent)));

// When a dry quota comes back: the latest reset among the windows that are empty.
function resetOf(quota, reserve) {
  const dry = quotaWindows(quota).filter((window) => Number(window.remainingPercent) <= reserve);
  const times = dry.map((window) => Date.parse(window.resetsAt || "")).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

// Every quota an engine can draw on: its usual account, then the other connected ones.
export function accountQuotas(quotas, engine, model) {
  const primary = engine === "antigravity" ? antigravityFamily(quotas?.[engine], model) : quotas?.[engine];
  return [primary, ...(quotas?.[ACCOUNTS[engine]] || []).filter((account) => account?.connected !== false && !account?.duplicateOf).map((account) => account.quota)].filter(Boolean);
}

// Capacity of one engine over all its connected accounts: the quota switch moves an agent to the roomiest one.
export function engineCapacity(quotas, engine, { model, now = Date.now(), reservePercent = PACING.reservePercent } = {}) {
  if (!QUOTA_ENGINES.includes(engine)) return { engine, available: true, known: false, remainingPercent: null, resetsAt: null };
  const candidates = accountQuotas(quotas, engine, model);
  // A reading up to 6 h old still says whether a window ran dry: overnight, pollers slow down.
  const recent = (quota) => { const updated = Date.parse(quota.updatedAt || ""); return Number.isFinite(updated) && now - updated <= 6 * 3_600_000; };
  const confirmed = candidates.filter((quota) => quotaWindows(quota).length && recent(quota));
  if (!confirmed.length) return { engine, available: true, known: false, remainingPercent: null, resetsAt: null };
  const best = confirmed.map((quota) => ({ quota, remaining: lowest(quota) })).sort((a, b) => b.remaining - a.remaining)[0];
  const available = best.remaining > reservePercent;
  const resets = confirmed.map((quota) => resetOf(quota, reservePercent)).filter(Boolean);
  return {
    engine, available, known: true, fresh: quotaConfirmed(best.quota, now, 15 * MINUTE),
    remainingPercent: best.remaining,
    resetsAt: available ? null : (resets.length ? new Date(Math.min(...resets)).toISOString() : null),
  };
}

const activeStates = new Set(["running", "review"]);

// One pass of the scheduler: which parts to launch now, or why not and until when.
export function paceDecision({ plan, now = Date.now(), capacities = {}, pacing = PACING }) {
  const parts = plan.parts;
  const running = parts.filter((part) => activeStates.has(part.state));
  const ready = readyParts(parts);
  const open = parts.filter((part) => part.state === "pending");
  if (!ready.length && !running.length) return { action: "finish", launch: [] };
  const schedule = plan.schedule || { mode: "now" };
  let window = null;
  if (schedule.mode === "window") {
    window = windowBounds(schedule, now);
    if (!window.open) return { action: "wait", reason: "window", resumeAt: window.startAt, launch: [] };
  }
  if (!ready.length) return { action: "idle", reason: "running", launch: [] };
  const maxParallel = Math.max(1, Math.min(pacing.maxParallel, Number(schedule.maxParallel) || 2));
  let slots = maxParallel - running.length;
  if (slots <= 0) return { action: "idle", reason: "parallel", launch: [] };
  const allowFallback = schedule.allowFallback !== false;
  const launch = [];
  const blockedResets = [];
  const used = new Map();
  for (const part of ready) {
    if (slots <= 0) break;
    const requested = capacities[part.engine];
    const own = part.engine === "antigravity" && part.model ? requested?.pools?.[usesGemini(part.model) ? "gemini" : "claude"] ?? requested : requested;
    const pick = (engine) => {
      const capacity = engine === part.engine ? own : capacities[engine];
      if (!capacity?.available) return null;
      // Unread quota: one part at a time on that engine, never a burst.
      if (!capacity.known && (used.get(engine) || 0) + running.filter((item) => item.engine === engine).length >= 1) return null;
      return capacity;
    };
    let engine = part.engine;
    let capacity = engine ? pick(engine) : null;
    let fallback = false;
    if (!capacity && allowFallback) {
      const alternative = Object.values(capacities).filter((item) => item.engine !== part.engine && pick(item.engine)).sort((a, b) => (b.remainingPercent ?? 50) - (a.remainingPercent ?? 50))[0];
      if (alternative) { engine = alternative.engine; capacity = alternative; fallback = true; }
    }
    if (!capacity) {
      blockedResets.push(own?.resetsAt ? Date.parse(own.resetsAt) : null);
      continue;
    }
    // Spread over the window when the quota left would not cover each remaining part.
    if (window && capacity.known && running.length + launch.length > 0) {
      const share = capacity.remainingPercent / Math.max(1, open.length);
      const interval = (window.endAt - now) / Math.max(1, open.length);
      const last = Date.parse(plan.lastLaunchAt || "");
      if (share < pacing.sharePercent && Number.isFinite(last) && now - last < interval) {
        return { action: launch.length ? "launch" : "wait", reason: "pace", resumeAt: last + interval, launch };
      }
    }
    launch.push({ partId: part.id, engine, model: fallback ? null : part.model, fallback });
    used.set(engine, (used.get(engine) || 0) + 1);
    slots -= 1;
  }
  if (launch.length) return { action: "launch", launch };
  if (blockedResets.length && !running.length) {
    const known = blockedResets.filter(Number.isFinite);
    return { action: "pause", reason: "quota", resumeAt: known.length ? Math.min(...known) : now + pacing.unknownRetryMs, launch: [] };
  }
  return { action: "idle", reason: blockedResets.length ? "quota" : "running", launch: [] };
}

export function planSummary(plan, now = Date.now()) {
  const pick = (state) => plan.parts.filter((part) => part.state === state);
  const done = pick("done"), failed = pick("failed");
  const open = plan.parts.filter((part) => ["pending", "running", "review"].includes(part.state));
  return {
    at: new Date(now).toISOString(),
    done: done.map((part) => part.title),
    failed: failed.map((part) => ({ title: part.title, error: part.error || null, errorCode: part.errorCode || null })),
    open: open.map((part) => ({ title: part.title, state: part.state })),
    pauses: (plan.pauses || []).slice(-5),
  };
}
