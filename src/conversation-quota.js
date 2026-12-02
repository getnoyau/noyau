// SPDX-License-Identifier: AGPL-3.0-only
const QUOTA_PATTERN = /usage limit|limite d'utilisation|rate limit|individual quota reached|resource_exhausted|quota (atteint|reached|exceeded|depasse|dépassé)|try again (at|in)|upgrade (to pro|your subscription)|plan limit|out of credits/i;

// A historical provider error is not evidence of the current account quota.
export function conversationQuotaExhausted({ session, messages, activity, quota, pending = false, paneQuotaExhausted = false, now = Date.now() }) {
  const windows = Array.isArray(quota?.windows) ? quota.windows : [quota?.fiveHour, quota?.sevenDay].filter(Boolean);
  const known = windows.filter((w) => Number.isFinite(w.remainingPercent));
  // A reading of this account taken in the last minutes beats an old limit line left on screen (e.g. after an account switch).
  const liveAt = Date.parse(quota?.updatedAt || '');
  if (known.length >= 2 && known.every((w) => w.remainingPercent > 0) && Number.isFinite(liveAt) && liveAt <= now + 60_000 && now - liveAt < 3 * 60_000) return false;
  if (paneQuotaExhausted) return true;
  const last = messages.at(-1);
  // Vrai message de limite = court; une réponse qui parle de quotas n'en est pas un.
  const lastError = last?.direction === 'out' && String(last.text || '').length < 400 && QUOTA_PATTERN.test(last.text || '');
  const errorAt = Date.parse(last?.at || '');
  const updatedAt = Date.parse(quota?.updatedAt || '');
  const freshAvailable = known.length && known.every((w) => w.remainingPercent > 0) && Number.isFinite(updatedAt) && Number.isFinite(errorAt) && updatedAt > errorAt;
  const exhausted = known.filter((w) => w.remainingPercent <= 0);
  const resetPassed = exhausted.length && exhausted.every((w) => Number.isFinite(Date.parse(w.resetsAt || '')) && Date.parse(w.resetsAt) <= now);
  if (freshAvailable || resetPassed) return false;
  if (session.quotaExhausted || ['exhausted', 'limited'].includes(session.agentStatus?.state)) return true;
  if (pending || session.agentStatus?.state === 'working' || last?.direction === 'in') return false;
  return Boolean((activity && QUOTA_PATTERN.test(activity)) || lastError);
}
