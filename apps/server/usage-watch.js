// SPDX-License-Identifier: AGPL-3.0-only
import { logEvent } from "./observability.js";
import { isSameReset } from "./usage.js";

const MINUTE_MS = 60_000;
const HISTORY_MS = 35 * MINUTE_MS;
const REPEAT_MS = 6 * 3600_000;
// A subscription dropping this fast is worth a look, whoever spends it.
const FAST_DROPS = [
  { isWeekly: false, points: 30, withinMs: 15 * MINUTE_MS },
  { isWeekly: true, points: 8, withinMs: 30 * MINUTE_MS },
];
const WEEK_MINUTES = 7 * 24 * 60;
const BUSY_CALLER_PER_HOUR = 120;

// One shape for every stored quota: [{ isWeekly, remaining, resetsAt, observedAt }].
export function quotaWindows(quota) {
  if (!quota) return [];
  const listed = Array.isArray(quota.windows)
    ? quota.windows.map((window) => ({ isWeekly: window.windowMinutes >= WEEK_MINUTES, remaining: window.remainingPercent, resetsAt: window.resetsAt, observedAt: window.observedAt }))
    : [{ isWeekly: false, remaining: quota.fiveHour?.remainingPercent, resetsAt: quota.fiveHour?.resetsAt, observedAt: quota.fiveHour?.observedAt }, { isWeekly: true, remaining: quota.sevenDay?.remainingPercent, resetsAt: quota.sevenDay?.resetsAt, observedAt: quota.sevenDay?.observedAt }];
  return listed.filter((window) => Number.isFinite(window.remaining));
}

// Who spends a subscription, from the proxy's counters and the per-agent usage.
export function likelyCause({ proxy, engine, usage }) {
  const backend = (proxy?.backends || []).find((item) => item.id === engine);
  const [caller, calls] = Object.entries(proxy?.callersLastHour || {}).sort((a, b) => b[1] - a[1])[0] || [];
  if (backend?.requestsLastHour >= BUSY_CALLER_PER_HOUR / 2) {
    return `${backend.requestsLastHour} background calls went through the model proxy in the last hour${caller ? `, ${calls} of them from ${caller}` : ""}.`;
  }
  const provider = usage?.providers?.[engine];
  const [top] = provider?.rows || [];
  const share = top && provider.totals?.fresh ? Math.round((top.fresh / provider.totals.fresh) * 100) : 0;
  if (share >= 30) return `Agent ${top.name || top.agentId} used ${share} % of it.`;
  const [folder] = provider?.outside?.folders || [];
  if (folder && folder.fresh > (top?.fresh || 0)) return "Most of it comes from a command run outside Noyau's agents.";
  return "No single agent stands out: several are working at the same time.";
}

/**
 * Watches in the background for what drains subscriptions without anyone asking: a quota that falls too fast,
 * a caller flooding the model proxy, a background feature at its limit. Tells the administrator once, with the cause.
 */
export class UsageWatch {
  constructor({ engines, quotaStats, overLimit, proxyUrl, notify, fetchImpl = (...args) => fetch(...args), now = () => Date.now(), intervalMs = MINUTE_MS }) {
    Object.assign(this, { engines, quotaStats, overLimit, proxyUrl, notify, fetchImpl, now, intervalMs });
    this.samples = new Map();
    this.told = new Map();
  }

  start() {
    this.timer = setInterval(() => this.tick().catch((error) => logEvent("warn", "usage_watch_failed", { message: error.message })), this.intervalMs);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }

  // Drop of a window over its own period, between the times it was read; a new reset starts over.
  drop(key, { isWeekly, remaining, resetsAt, observedAt }) {
    const now = this.now();
    const { points, withinMs } = FAST_DROPS.find((rule) => rule.isWeekly === isWeekly);
    const at = Math.min(Date.parse(observedAt || "") || now, now);
    const known = this.samples.get(key) || [];
    const last = known.at(-1);
    const isRenewed = Boolean(last) && !isSameReset(last.resetsAt, resetsAt);
    // Until its reset a window only goes down: a rise corrects an old reading, and falling back from it spends nothing.
    const left = last && !isRenewed ? Math.min(last.remaining, remaining) : remaining;
    const kept = isRenewed ? [] : known.filter((sample) => sample.at <= at && now - sample.at <= HISTORY_MS);
    const samples = [...kept, { at, remaining: left, resetsAt }];
    this.samples.set(key, samples);
    if (now - at > withinMs) return null;
    const first = samples.find((sample) => at - sample.at <= withinMs);
    const lost = first.remaining - left;
    return lost >= points ? { lost, remaining: left, minutes: Math.max(1, Math.round((at - first.at) / MINUTE_MS)) } : null;
  }

  async proxyHealth() {
    try {
      const response = await this.fetchImpl(new URL("/health", this.proxyUrl), { signal: AbortSignal.timeout(3000) });
      return response.ok ? await response.json() : null;
    } catch { return null; } // No proxy on this machine: quotas and agents are still watched.
  }

  async tell(key, entry) {
    const now = this.now();
    if (now - (this.told.get(key) ?? -Infinity) < REPEAT_MS) return;
    this.told.set(key, now);
    logEvent("warn", "usage_watch_alert", { key, body: entry.body });
    await this.notify({ kind: "usage", level: "action", group: `usage-watch-${key}`, url: "/?view=dashboard", ...entry });
  }

  async tick() {
    const proxy = await this.proxyHealth();
    for (const { key, engine, label, quota } of this.engines()) {
      const drops = quotaWindows(quota).map((window) => [window, this.drop(`${key}:${window.isWeekly ? "week" : "short"}`, window)]).filter(([, drop]) => drop);
      if (!drops.length) continue;
      const [window, drop] = drops[0];
      const usage = await this.quotaStats.query({ from: this.now() - HISTORY_MS, to: this.now() }).catch(() => null);
      await this.tell(`drop-${key}`, {
        title: `${label} is being used unusually fast`,
        body: `${Math.round(drop.lost)} % of the ${window.isWeekly ? "weekly" : "5-hour"} quota went in ${drop.minutes} min, ${Math.round(drop.remaining)} % left. ${likelyCause({ proxy, engine, usage })}`,
      });
    }
    for (const [caller, calls] of Object.entries(proxy?.callersLastHour || {})) {
      if (calls >= BUSY_CALLER_PER_HOUR) await this.tell(`caller-${caller}`, { title: "A program is calling the AI in a loop", body: `${caller} made ${calls} background calls in the last hour. Past the hourly limits the proxy stops using the subscriptions.` });
    }
    for (const { name, label, hourlyLimit } of this.overLimit()) {
      await this.tell(`feature-${name}`, { title: `${label} is paused`, body: `This background feature reached its limit of ${hourlyLimit} AI calls per hour. It resumes by itself.` });
    }
  }
}
