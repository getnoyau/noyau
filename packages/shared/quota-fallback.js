// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { antigravityFamily } from "./antigravity-family.js";

// Key of a subscription: an engine account, or the PC's usual account ("primary"). Antigravity only has one.
export const subscriptionKey = (engine, accountId = null) => engine === "antigravity" && !accountId ? "antigravity" : `${engine}:${accountId || "primary"}`;

// Codex/Antigravity : windows[] ; Claude : fiveHour/sevenDay.
export const quotaWindows = (quota) => Array.isArray(quota?.windows) ? quota.windows : [quota?.fiveHour, quota?.sevenDay].filter(Boolean);

// All windows read less than 15 min ago and positive: an unknown quota never counts as available.
export function quotaConfirmed(quota, now = Date.now(), maxAgeMs = 15 * 60_000) {
  const updated = Date.parse(quota?.updatedAt || "");
  if (!Number.isFinite(updated) || updated > now || now - updated > maxAgeMs) return false;
  const windows = quotaWindows(quota);
  return windows.length > 0 && windows.every((window) => Number.isFinite(window.remainingPercent) && window.remainingPercent > 0 && window.remainingPercent <= 100);
}

// A window at 0 % that has not reset yet: a reading with a future reset stays valid however old it is.
export function quotaExhausted(quota, now = Date.now(), maxAgeMs = 15 * 60_000) {
  const updated = Date.parse(quota?.updatedAt || "");
  const fresh = Number.isFinite(updated) && updated <= now && now - updated <= maxAgeMs;
  return quotaWindows(quota).some((window) => {
    if (!Number.isFinite(window?.remainingPercent) || window.remainingPercent > 0) return false;
    const reset = Date.parse(window.resetsAt || "");
    return Number.isFinite(reset) ? reset > now : fresh;
  });
}

// Only suggest a different engine when every reported quota window is fresh and positive.
// The migration starts the target on its usual account, so that subscription must be enabled.
// With quotas.claudeAccounts, a funded Claude account from the settings is offered as "claude:<accountId>"
// when the usual Claude account is out of quota.
export function quotaFallbacks({ assistant, assistants, restrictions, quotas, now = Date.now() }) {
  const engineOk = (id) => id !== assistant && assistants?.[id] !== false && !assistants?.adminDisabled?.includes(id) && (!restrictions || restrictions.engines?.includes(id));
  return ["claude", "codex", "antigravity"].flatMap((id) => {
    if (!engineOk(id)) return [];
    if (!assistants?.disabledSubscriptions?.includes(subscriptionKey(id)) && quotaConfirmed(id === "antigravity" ? antigravityFamily(quotas?.[id]) : quotas?.[id], now)) return [id];
    if (id !== "claude" || !Array.isArray(quotas?.claudeAccounts)) return [];
    const account = quotas.claudeAccounts
      .filter((item) => item?.id && item.id !== "primary" && item.connected && !item.router && !item.duplicateOf && !assistants?.disabledSubscriptions?.includes(subscriptionKey("claude", item.id)) && quotaConfirmed(item.quota, now))
      .sort((a, b) => (b.quota.sevenDay?.remainingPercent ?? 0) - (a.quota.sevenDay?.remainingPercent ?? 0))[0];
    return account ? [`claude:${account.id}`] : [];
  });
}
