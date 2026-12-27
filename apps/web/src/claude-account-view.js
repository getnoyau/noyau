// SPDX-License-Identifier: AGPL-3.0-only
const FRESH_FOR_MS = 15 * 60_000;
// Anthropic's usage endpoint can throttle (HTTP 429) for up to 6 hours; keep the last real reading instead of showing "No reading yet".
const QUOTA_FRESH_FOR_MS = 6 * 60 * 60_000;
// Both dates are stamped by the server while the device clock judges them: it may run a little early (lead) or late.
const SMALL_LEAD_MS = 5 * 60_000;
const DEVICE_LAG_MS = 10 * 60_000;
function isFresh(timestamp, now, maxAge = FRESH_FOR_MS, lead = SMALL_LEAD_MS) {
  const ageMs = now - Date.parse(timestamp);
  return ageMs >= -lead && ageMs <= maxAge;
}

export function freshClaudeLimitResets(quota, now = Date.now()) {
  if (!["usage-live", "statusline-live"].includes(quota?.source) || quota.status === "loggedOut") return null;
  const timestamp = quota.limitResetsUpdatedAt || (quota.source === "usage-live" && quota.updatedAt);
  if (!isFresh(timestamp, now, FRESH_FOR_MS)) return null;
  const grants = quota.limitResets?.grants?.filter((grant) => grant.left > 0 && (!grant.endsAt || Date.parse(grant.endsAt) > now));
  return grants?.length ? { grants, left: grants.reduce((sum, grant) => sum + grant.left, 0) } : null;
}

const readings = (quota, keep) => [["5 h", quota?.fiveHour], ["7 j", quota?.sevenDay]]
  .filter(([, value]) => Number.isFinite(value?.remainingPercent) && keep(value))
  .map(([label, value]) => ({ label, ...value }));

// An old or missing reading is never current quota: windows stays empty. lastWindows keeps what was last read,
// for display with its age, without the windows that renewed since.
export function claudeAccountView(account, now = Date.now()) {
  const checked = isFresh(account?.checkedAt, now, FRESH_FOR_MS, DEVICE_LAG_MS);
  // The server checked the account at checkedAt: a device running late cannot date "now" before that.
  const serverNow = checked ? Math.max(now, Date.parse(account.checkedAt)) : now;
  const updatedAt = account?.quota?.updatedAt;
  const fresh = isFresh(updatedAt, serverNow, QUOTA_FRESH_FOR_MS);
  const trusted = ["usage-live", "statusline-live"].includes(account?.quota?.source);
  const usable = account?.connected && checked && trusted;
  const windows = usable && fresh ? readings(account.quota, () => true) : [];
  const ageMs = serverNow - Date.parse(updatedAt);
  const isOld = usable && ageMs > QUOTA_FRESH_FOR_MS;
  const lastWindows = isOld ? readings(account.quota, (value) => !value.renewed && !(Date.parse(value.resetsAt || "") <= serverNow)) : [];
  const wasRead = isOld && readings(account.quota, () => true).length > 0;
  // A failed read keeps the last figures: their age is then said, however recent.
  const failed = Boolean(account?.readFailed) && usable && readings(account.quota, () => true).length > 0;
  let notice = null;
  if (!checked) notice = "checking";
  else if (!account.connected) notice = account.tokenExpired ? "tokenExpired" : "disconnected";
  else if (account.router) notice = "router";
  else if (account.tokenExpired) notice = "tokenExpired";
  else if (!account.identityKnown) notice = "identityUnknown";
  else if (account.duplicateOf) notice = "duplicate";
  // A read under way is said only when there is no current figure to show meanwhile.
  else if (account.reading && !windows.length) notice = "reading";
  else if (account.readFailed) notice = "readFailed";
  else if (lastWindows.length) notice = "old";
  else if (!windows.length) notice = "unavailable";
  else if (windows.some((value) => value.remainingPercent === 0 && Number.isFinite(Date.parse(value.resetsAt || "")) && Date.parse(value.resetsAt) <= serverNow)) notice = "resetPending";
  const sameOwner = account?.connected && !account.tokenExpired && !account.router && account.identityKnown;
  return {
    windows,
    lastWindows: sameOwner ? lastWindows : [],
    readAgeMs: wasRead || failed ? ageMs : null,
    isReading: Boolean(account?.reading),
    notice,
    limitResets: checked && fresh && sameOwner ? freshClaudeLimitResets(account.quota, serverNow) : null,
  };
}

// The primary CLI profile can be the same login as a named extra profile.
// Avoid inventing a third account, without removing or modifying any profile.
export function visibleClaudeAccounts(accounts) {
  if (!Array.isArray(accounts)) return [];
  return accounts.some((account) => account.id !== "primary" && account.connected && account.identityKnown && account.duplicateOf === "primary")
    ? accounts.filter((account) => account.id !== "primary")
    : accounts;
}

// Present the primary login under its named profile when identity was verified.
export function currentClaudeAccountOption(accounts, currentId) {
  const current = currentId || "primary";
  const visible = visibleClaudeAccounts(accounts);
  if (visible.some((account) => account.id === current)) return current;
  if (current === "primary") return visible.find((account) => account.connected && account.identityKnown && account.duplicateOf === "primary")?.id || current;
  return current;
}

// Names the other visible profile signed in to the same login, so a mislabelled profile is obvious.
export function sameClaudeAccountAs(visible, account) {
  if (!account?.identityKnown) return null;
  const group = (item) => item.duplicateOf || item.id;
  const index = visible.findIndex((other) => other.id !== account.id && other.identityKnown && group(other) === group(account));
  return index === -1 ? null : `Claude ${index + 1}`;
}
