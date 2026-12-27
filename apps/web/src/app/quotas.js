// SPDX-License-Identifier: AGPL-3.0-only
import { antigravityShown } from "../../../../packages/shared/antigravity-family.js";
import { tr, trCount, LOCALE } from "../i18n.js";
import { claudeAccountView, freshClaudeLimitResets, sameClaudeAccountAs, visibleClaudeAccounts } from "../claude-account-view.js";

export function providerQuota(quotas, assistant) {
  if (assistant === "codex") {
    const windows = quotas?.codex?.windows || [];
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  if (["claude", "claude-design"].includes(assistant)) {
    const windows = [quotas?.claude?.fiveHour, quotas?.claude?.sevenDay].filter(Boolean);
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  if (assistant === "antigravity") {
    const windows = antigravityShown(quotas?.antigravity)?.windows || [];
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  return null;
}

const resetDate = (value) => new Intl.DateTimeFormat(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value));

export function formatReset(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return tr("common.unknownReset");
  return `${tr("common.resets")} ${resetDate(value)}`;
}

// The server reads Antigravity every 5 minutes: past this age the readings have been failing.
const ANTIGRAVITY_STALE_MS = 60 * 60_000;

// Why the Antigravity card lacks a current 5 h window: old reading, weekly limit used up, or a window agy does not report.
export function antigravityNotice(quota, now = Date.now()) {
  if (now - Date.parse(quota?.updatedAt || "") > ANTIGRAVITY_STALE_MS) return tr("app.quotaUnavailableOutdated");
  return unavailableNotice(antigravityShown(quota));
}

function unavailableNotice(quota) {
  if (!quota?.unavailableWindows?.length) return "";
  const spent = (quota.windows || []).find((window) => window.remainingPercent === 0);
  return spent ? pausedNotice(spent) : tr("app.antigravityWindowNotReported");
}

function pausedNotice(spent) {
  return Number.isFinite(Date.parse(spent.resetsAt || "")) ? tr("app.antigravityPausedUntil", resetDate(spent.resetsAt)) : tr("app.antigravityPaused");
}

// Under a dial, a single small marker: the full date stays on hover.
export function resetShort(value) {
  const minutes = Math.round((new Date(value).getTime() - Date.now()) / 60_000);
  if (!value || !Number.isFinite(minutes)) return "";
  if (minutes <= 0) return tr("app.renewed");
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
  return tr("app.dH2", Math.floor(hours / 24), hours % 24);
}

// Time left before renewal: more telling than a date to know whether an agent can be started.
export function resetCountdown(value) {
  const target = new Date(value).getTime();
  if (!value || Number.isNaN(target)) return tr("app.unknownReset");
  const minutes = Math.round((target - Date.now()) / 60_000);
  if (minutes <= 0) return tr("app.renewed");
  if (minutes < 60) return tr("app.min", minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? tr("app.h2", hours, minutes % 60) : tr("app.h", hours);
  return tr("app.dH", Math.floor(hours / 24), hours % 24);
}

const lowestWindow = (windows) => {
  const valid = (windows || []).filter((window) => Number.isFinite(Number(window?.remainingPercent)));
  if (!valid.length) return null;
  const min = valid.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev));
  return { percent: Number(min.remainingPercent), resetsAt: min.resetsAt || null };
};

// Quota of the best account a new agent can start on: one exhausted account must not hide another with quota left.
export function bestProviderQuota(quotas, assistant) {
  if (assistant === "claude") {
    const accounts = visibleClaudeAccounts(quotas?.claudeAccounts).filter((account) => account.enabled !== false && !account.duplicateOf);
    const readings = accounts.map((account) => lowestWindow(claudeAccountView(account).windows)).filter(Boolean);
    if (readings.length) return { ...readings.reduce((best, quota) => (quota.percent > best.percent ? quota : best)), account: true };
    return providerQuota(quotas, assistant);
  }
  const extra = assistant === "codex" ? quotas?.codexAccounts : (quotas?.engineAccounts || []).filter((account) => account.engine === assistant);
  return [providerQuota(quotas, assistant), ...(extra || []).map((account) => lowestWindow(account.windows))]
    .filter((quota) => quota && Number.isFinite(Number(quota.percent)))
    .reduce((best, quota) => (!best || Number(quota.percent) > Number(best.percent) ? quota : best), null);
}

// State shown on an engine card: missing, signed out, remaining quota or ready.
export function engineCardStatus(id, assistants, quotas) {
  if (assistants?.[id] === false) return { status: tr("common.notInstalled"), tone: "off" };
  if (id === "shell") return { status: tr("app.pc"), tone: "neutral" };
  const quota = bestProviderQuota(quotas, id);
  if (id === "claude" && !quota?.account && quotas?.claude?.status === "loggedOut") return { status: tr("app.signedOut"), tone: "error" };
  const percent = Number(quota?.percent);
  if (quota && Number.isFinite(percent)) return { status: tr("app.leftSingular", Math.max(0, Math.round(percent))), tone: percent <= 0 ? "error" : percent < 20 ? "warn" : "ok" };
  return { status: tr("common.ready"), tone: "ok" };
}

// "8 hr. ago", "3 days ago": how old a reading is.
export function readingAge(ageMs) {
  const format = new Intl.RelativeTimeFormat(LOCALE, { numeric: "always", style: "short" });
  const minutes = Math.round(ageMs / 60_000);
  if (minutes < 60) return format.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? format.format(-hours, "hour") : format.format(-Math.floor(hours / 24), "day");
}

// What a Claude account card says under its name.
export function claudeAccountNotice(account) {
  const text = {
    checking: () => tr("app.checkingAccount"), disconnected: () => tr("common.signPending"), identityUnknown: () => tr("app.identityCouldNotVerified"),
    router: () => tr("app.apiProviderQuotaNotTracked"), duplicate: () => tr("common.reconnectionRequired"), unavailable: () => tr("common.noReadingYet"),
    resetPending: () => tr("app.resetNeedsVerification"), tokenExpired: () => tr("common.tokenExpired"),
    old: () => tr("quota.readAgo", readingAge(account.readAgeMs)), renewedSince: () => tr("quota.renewedSinceRead", readingAge(account.readAgeMs)),
  }[account.notice]?.() || "";
  const explains = ["old", "renewedSince", "unavailable"].includes(account.notice) && account.silentAgents > 0;
  return explains ? `${text}. ${trCount(account.silentAgents, "quota.silentAgent", "quota.silentAgents")}` : text;
}

// The windows a card draws: the current ones, otherwise the last ones read, marked old.
const shownClaudeRow = (row) => (row.windows.length || !row.lastWindows.length ? row : { ...row, windows: row.lastWindows, isOld: true });

// A single account keeps its card quiet unless the figures need their age or a reason.
export const oldNotice = (row) => (["old", "renewedSince"].includes(row?.notice) || (row?.notice === "unavailable" && row.silentAgents > 0) ? claudeAccountNotice(row) : "");

// Readings per engine as the home board shows them: 7-day Codex label, Antigravity windows, Claude accounts.
export function quotaSources(quotas = {}) {
  const antigravityWindows = antigravityShown(quotas.antigravity)?.windows || [];
  const codexWindows = (quotas.codex?.windows || []).map((item) => ({ ...item, label: item.windowMinutes >= 10_080 ? "7 j" : item.label }));
  const claudeAccounts = visibleClaudeAccounts(quotas.claudeAccounts);
  const multiClaude = claudeAccounts.length > 1;
  const claudeRows = claudeAccounts.map((account, index) => shownClaudeRow({ ...account, ...claudeAccountView(account), sameAs: sameClaudeAccountAs(claudeAccounts, account), label: `Claude ${index + 1} · ${account.id === "primary" ? tr("common.primary") : account.name}` }));
  // A single Claude account: the main account's plan, otherwise the one from the quota reading (member profiles).
  const claudePlan = (claudeRows[0]?.connected ? claudeRows[0].plan : null) || quotas.claude?.plan || null;
  const singleLimitResets = claudeRows.length ? claudeRows[0].limitResets : freshClaudeLimitResets(quotas.claude);
  const claudeWindows = claudeRows.length ? (claudeRows[0]?.windows || []) : [
    quotas.claude?.fiveHour && { label: "5 h", ...quotas.claude.fiveHour },
    quotas.claude?.sevenDay && { label: "7 j", ...quotas.claude.sevenDay },
  ].filter(Boolean);
  return { antigravityWindows, codexWindows, claudeRows, multiClaude, claudePlan, singleLimitResets, claudeWindows };
}

// One row per subscription (engine account) with its windows; installed(provider) hides engines missing here.
export function quotaAccounts(quotas = {}, { codexAccounts = [], installed = () => true } = {}) {
  const { antigravityWindows, codexWindows, claudeRows, multiClaude, claudePlan, singleLimitResets, claudeWindows } = quotaSources(quotas);
  return [
    { key: "codex", provider: "codex", name: codexAccounts.length ? tr("app.codexMain") : tr("common.codex"), plan: quotas.codex?.plan, windows: codexWindows },
    ...codexAccounts.filter((account) => account.connected !== false).map((account) => ({ key: `codex-${account.id}`, provider: "codex", name: `Codex · ${account.name}`, plan: account.plan, windows: account.quota || [], empty: account.quota ? "" : tr("app.reading") })),
    ...(multiClaude
      ? claudeRows.map((account) => ({ key: `claude-${account.id}`, provider: "claude", name: account.label, plan: account.plan, limitResets: account.limitResets, windows: account.windows || [], isOld: account.isOld, notice: claudeAccountNotice(account), noticeKind: account.notice || null, account }))
      : [{ key: "claude", provider: "claude", name: tr("common.claude"), plan: claudePlan, limitResets: singleLimitResets, windows: claudeWindows, isOld: claudeRows[0]?.isOld, notice: oldNotice(claudeRows[0]), empty: quotas.claude?.status === "loggedOut" ? tr("app.signedOutReconnectClaude") : tr("common.unknownReset") }]),
    { key: "antigravity", provider: "antigravity", name: tr("common.antigravity"), plan: quotas.antigravity?.plan, windows: antigravityWindows, notice: antigravityNotice(quotas.antigravity) },
  ].filter((row) => installed(row.provider));
}

// A live reading: null means "not read yet", not 0 %.
export const hasReading = (window) => !window.disabled && window.remainingPercent != null && Number.isFinite(Number(window.remainingPercent));

// The window closest to its limit, the one a ring shows.
export function tightestWindow(windows) {
  return (windows || []).filter(hasReading)
    .reduce((tight, window) => (!tight || Number(window.remainingPercent) < Number(tight.remainingPercent) ? window : tight), null);
}
