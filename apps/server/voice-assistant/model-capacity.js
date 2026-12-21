// SPDX-License-Identifier: AGPL-3.0-only
// Whether the model proxy can answer a spoken request now. Read before each call: a person speaking must hear "busy, retry
// in N minutes" at once, not wait for a slow fallback that ends as "not understood".
const HEALTH_TIMEOUT_MS = 1000;
const MINUTE_MS = 60_000;

export class AssistantBusyError extends Error {
  constructor(minutes = null) {
    super("The model is over its limit.");
    this.code = "assistant-busy";
    this.minutes = minutes;
  }
}

const minutesUntil = (at, now) => { const time = Date.parse(at || ""); return time > now ? Math.ceil((time - now) / MINUTE_MS) : null; };

// null = free, or unknown (another proxy, no Claude there): the call is then tried as usual. Else { minutes }, null when the proxy gives no time.
export function busyFrom(health, now = Date.now()) {
  const claude = Array.isArray(health?.backends) ? health.backends.find((backend) => backend?.id === "claude") : null;
  if (!claude) return null;
  if (claude.available === false) return { minutes: minutesUntil(claude.exhaustedUntil, now) };
  if (claude.hourlyLimit > 0 && claude.requestsLastHour >= claude.hourlyLimit) return { minutes: minutesUntil(claude.hourlyFreeAt, now) };
  return null;
}

export async function assertCapacity({ url, fetchImpl = fetch, signal, now = Date.now } = {}) {
  let health;
  try {
    const response = await fetchImpl(new URL("/health", url), { signal: AbortSignal.any([AbortSignal.timeout(HEALTH_TIMEOUT_MS), ...(signal ? [signal] : [])]) });
    health = response.ok ? await response.json() : null;
  } catch { return; }
  const busy = busyFrom(health, now());
  if (busy) throw new AssistantBusyError(busy.minutes);
}
