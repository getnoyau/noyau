// SPDX-License-Identifier: AGPL-3.0-only
// Selection only: callers must authenticate accounts through Claude Code and
// explicitly coordinate session migration before actually switching anything.
// rank(account) -> number: the saved priority goes first when there is one.
export function selectClaudeAccount(accounts, { currentId, now = Date.now(), maxAgeMs = 15 * 60_000, rank = null } = {}) {
  const eligible = accounts.filter((account) => {
    if (!account || typeof account.id !== "string" || !account.id || account.id === currentId || account.connected !== true) return false;
    const quota = account.quota;
    const updated = Date.parse(quota?.updatedAt);
    if (!Number.isFinite(updated) || updated > now || now - updated > maxAgeMs) return false;
    return [quota?.fiveHour, quota?.sevenDay].every((window) =>
      typeof window?.remainingPercent === "number" && Number.isFinite(window.remainingPercent) && window.remainingPercent > 0 && window.remainingPercent <= 100);
  });
  return eligible.sort((a, b) => (rank ? rank(a) - rank(b) : 0) || b.quota.sevenDay.remainingPercent - a.quota.sevenDay.remainingPercent || a.id.localeCompare(b.id))[0] || null;
}

// A fallback must represent a different verified identity with fresh live quota.
export function selectClaudeFallback(accounts, { currentId, now = Date.now() } = {}) {
  const current = accounts.find((account) => account.id === currentId);
  if (!current?.connected || !current.identity) return null;
  return selectClaudeAccount(accounts.filter((account) => account.id !== "primary" && account.enabled !== false && !account.router && account.identity && account.identity !== current.identity && ["usage-live", "statusline-live"].includes(account.quota?.source)), { currentId, now });
}
