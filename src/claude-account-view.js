// SPDX-License-Identifier: AGPL-3.0-only
// Never present an expired, missing or future-dated reading as current quota.
export function claudeAccountView(account, now = Date.now()) {
  const checkedAt = Date.parse(account?.checkedAt || "");
  const checked = Number.isFinite(checkedAt) && checkedAt <= now && now - checkedAt <= 15 * 60_000;
  const updated = Date.parse(account?.quota?.updatedAt || "");
  const fresh = Number.isFinite(updated) && updated <= now && now - updated <= 15 * 60_000;
  const raw = [["5 h", account?.quota?.fiveHour], ["7 j", account?.quota?.sevenDay]];
  const trusted = ["usage-live", "statusline-live"].includes(account?.quota?.source);
  const windows = account?.connected && checked && fresh && trusted ? raw.filter(([, value]) => Number.isFinite(value?.remainingPercent)).map(([label, value]) => ({ label, ...value })) : [];
  let notice = null;
  if (!checked) notice = "checking";
  else if (!account.connected) notice = "disconnected";
  else if (account.router) notice = "router";
  else if (account.tokenExpired) notice = "tokenExpired";
  else if (!account.identityKnown) notice = "identityUnknown";
  else if (account.duplicateOf) notice = "duplicate";
  else if (!trusted || !fresh || !windows.length) notice = "unavailable";
  else if (windows.some((value) => value.remainingPercent === 0 && Number.isFinite(Date.parse(value.resetsAt || "")) && Date.parse(value.resetsAt) <= now)) notice = "resetPending";
  return { windows, notice };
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
