// SPDX-License-Identifier: AGPL-3.0-only
const QUOTA_PATTERN = /usage limit|limite d'utilisation|rate limit|individual quota reached|resource_exhausted|quota (atteint|reached|exceeded|depasse|dépassé)|try again (at|in)|upgrade (to pro|your subscription)|plan limit|out of credits/i;
// Matches apps/server/index.js QUOTA_EXHAUSTED_PERCENT: providers such as Codex can report up to 5% remaining while already rejecting requests.
const QUOTA_EXHAUSTED_PERCENT = 5;

// A historical provider error is not evidence of the current account quota.
export function conversationQuotaExhausted({ session, messages, activity, quota, pending = false, paneQuotaExhausted = false, paneLimitedAt = null, now = Date.now() }) {
  const windows = Array.isArray(quota?.windows) ? quota.windows : [quota?.fiveHour, quota?.sevenDay].filter(Boolean);
  const known = windows.filter((w) => Number.isFinite(w.remainingPercent));
  const hasHeadroom = known.length > 0 && known.every((w) => w.remainingPercent > QUOTA_EXHAUSTED_PERCENT);
  // A reading of this account taken in the last minutes beats an old limit line left on screen (e.g. after an account switch),
  // but not a limit that appeared after the reading: the account just ran out and the reading is stale.
  const liveAt = Date.parse(quota?.updatedAt || '');
  const readAfterLimit = !paneQuotaExhausted || !Number.isFinite(paneLimitedAt) || liveAt > paneLimitedAt;
  // Antigravity has separate quota pools (e.g. Gemini vs third-party models): general headroom does not clear an active pane limit.
  if (paneQuotaExhausted && session?.assistant === 'antigravity') return true;
  const minWindows = (session?.assistant === 'claude' || session?.assistant === 'codex') ? 2 : 1;
  if (known.length >= minWindows && hasHeadroom && readAfterLimit && Number.isFinite(liveAt) && liveAt <= now + 60_000 && now - liveAt < 5 * 60_000) return false;
  if (paneQuotaExhausted) return true;
  const last = messages.at(-1);
  // Real limit message = short; a reply that merely discusses quotas is not one.
  const lastError = last?.direction === 'out' && String(last.text || '').length < 400 && QUOTA_PATTERN.test(last.text || '');
  const errorAt = Date.parse(last?.at || '');
  const updatedAt = Date.parse(quota?.updatedAt || '');
  const freshAvailable = hasHeadroom && Number.isFinite(updatedAt) && Number.isFinite(errorAt) && updatedAt > errorAt;
  const exhausted = known.filter((w) => w.remainingPercent <= QUOTA_EXHAUSTED_PERCENT);
  const resetPassed = exhausted.length && exhausted.every((w) => Number.isFinite(Date.parse(w.resetsAt || '')) && Date.parse(w.resetsAt) <= now);
  if (freshAvailable || resetPassed) return false;
  if (session.quotaExhausted || ['exhausted', 'limited'].includes(session.agentStatus?.state)) return true;
  if (pending || session.agentStatus?.state === 'working' || last?.direction === 'in') return false;
  return Boolean((activity && QUOTA_PATTERN.test(activity)) || lastError);
}
