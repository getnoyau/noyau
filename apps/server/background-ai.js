// SPDX-License-Identifier: AGPL-3.0-only
import { TASK_PAUSED } from "./observability.js";

const HOUR_MS = 3600_000;
const DEFAULT_HOURLY_LIMIT = 30;
const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 60 * 60_000;
const HEALTH_TIMEOUT_MS = 2000;

const paused = (message) => Object.assign(new Error(message), { code: TASK_PAUSED });

// True when the proxy says its small Claude model cannot answer now: the call would fall to the local model, too slow
// for these features' time limits. A proxy without Claude or without this report is used as is.
export async function smallModelBusy(url, fetchImpl) {
  try {
    const response = await fetchImpl(new URL("/health", url).href, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    const claude = (await response.json()).backends.find((backend) => backend.id === "claude");
    return Boolean(claude) && (claude.available === false || (claude.hourlyLimit > 0 && claude.requestsLastHour >= claude.hourlyLimit));
  } catch { return false; }
}

/**
 * Model calls nobody asked for (titles, suggestions, task checks). Each feature runs on the proxy's small model,
 * has its own hourly budget, waits longer after each failure instead of asking again, and gives up when only the
 * local model is left: the feature then keeps its answer without AI.
 */
export class BackgroundAi {
  constructor({ backgroundTasks, fetchImpl = (...args) => fetch(...args), now = () => Date.now() }) {
    Object.assign(this, { backgroundTasks, fetchImpl, now });
    this.features = new Map();
  }

  // Returns a fetch to hand to the feature in place of the global one.
  fetchFor(name, { label, hourlyLimit = DEFAULT_HOURLY_LIMIT }) {
    const task = `ai-${name}`;
    const feature = { name, label, hourlyLimit, calls: [], refusedAt: null };
    this.features.set(name, feature);
    this.backgroundTasks.define(task, { label, baseMs: RETRY_BASE_MS, maxMs: RETRY_MAX_MS });
    return async (url, options = {}) => {
      if (!this.backgroundTasks.ready(task)) {
        this.backgroundTasks.state(task).skipped += 1;
        throw paused(`${label}: waiting after a failure.`);
      }
      if (this.callsLastHour(feature) >= hourlyLimit) {
        feature.refusedAt = this.now();
        this.backgroundTasks.state(task).skipped += 1;
        throw paused(`${label}: hourly limit reached.`);
      }
      if (await smallModelBusy(url, this.fetchImpl)) {
        this.backgroundTasks.state(task).skipped += 1;
        throw paused(`${label}: the small model is busy.`);
      }
      feature.calls.push(this.now());
      try {
        const response = await this.fetchImpl(url, { ...options, headers: { ...options.headers, "x-llm-tier": "mini", "x-llm-client": `noyau/${name}` } });
        if (!response.ok) throw new Error(`Model proxy answered ${response.status}`);
        this.backgroundTasks.succeed(task);
        return response;
      } catch (error) {
        this.backgroundTasks.fail(task, error);
        throw error;
      }
    };
  }

  callsLastHour(feature) {
    const since = this.now() - HOUR_MS;
    feature.calls = feature.calls.filter((at) => at > since);
    return feature.calls.length;
  }

  // Features that hit their hourly limit during the last hour, for the usage watch.
  overLimit() {
    return [...this.features.values()]
      .filter((feature) => feature.refusedAt && this.now() - feature.refusedAt < HOUR_MS)
      .map(({ name, label, hourlyLimit }) => ({ name, label, hourlyLimit }));
  }
}
