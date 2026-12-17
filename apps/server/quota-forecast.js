// SPDX-License-Identifier: AGPL-3.0-only
// Order of magnitude of the quota a launch of N agents uses, from what each agent used over the past week.
export const FORECAST_MIN_AGENTS = 3;
const MIN_MESSAGES = 5;
export const MAX_FORECAST_AGENTS = 20;

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

const round = (value) => (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10);

// stats: the quota-stats result with addQuotaEstimates applied. Idle agents (a few messages) would drag the figure down.
export function forecastQuota(stats, { agents = 1 } = {}) {
  const count = Math.min(Math.max(Math.round(Number(agents) || 1), 1), MAX_FORECAST_AGENTS);
  if (stats?.status !== "ok") return { agents: count, available: false, reason: "no-stats", providers: [] };
  const providers = [];
  for (const id of ["claude", "codex"]) {
    const provider = stats.providers?.[id];
    if (!provider?.estimate?.available) continue;
    const values = (provider.rows || [])
      .filter((row) => row.kind === "agent" && row.messages >= MIN_MESSAGES && Number.isFinite(row.percent) && row.percent > 0)
      .map((row) => row.percent)
      .sort((a, b) => a - b);
    if (values.length < FORECAST_MIN_AGENTS) continue;
    const perAgent = { low: round(quantile(values, 0.25)), typical: round(quantile(values, 0.5)), high: round(quantile(values, 0.75)) };
    providers.push({
      provider: id,
      basis: values.length,
      perAgent,
      total: { low: round(perAgent.low * count), typical: round(perAgent.typical * count), high: round(perAgent.high * count) },
    });
  }
  providers.sort((a, b) => b.basis - a.basis);
  return { agents: count, available: providers.length > 0, reason: providers.length ? null : "not-enough-history", providers };
}
