// SPDX-License-Identifier: AGPL-3.0-only
import { tr, LOCALE } from "../i18n.js";
import { claudeAccountView, visibleClaudeAccounts } from "../claude-account-view.js";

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
    const windows = quotas?.antigravity?.windows || [];
    if (!windows.length) return null;
    const min = windows.reduce((prev, curr) => (Number(curr.remainingPercent) < Number(prev.remainingPercent) ? curr : prev), windows[0]);
    return { percent: min.remainingPercent, resetsAt: min.resetsAt };
  }
  return null;
}

export function formatReset(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return tr("common.unknownReset");
  return `${tr("common.resets")} ${new Intl.DateTimeFormat(LOCALE, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value))}`;
}

// Sous un cadran, un seul petit repère: la date complète reste au survol.
export function resetShort(value) {
  const minutes = Math.round((new Date(value).getTime() - Date.now()) / 60_000);
  if (!value || !Number.isFinite(minutes)) return "";
  if (minutes <= 0) return tr("app.renewed");
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
  return tr("app.dH2", Math.floor(hours / 24), hours % 24);
}

// Temps restant avant renouvellement: plus parlant qu'une date pour savoir si on peut lancer un agent.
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

// État affiché sur la carte d'un moteur : absent, déconnecté, quota restant ou prêt.
export function engineCardStatus(id, assistants, quotas) {
  if (assistants?.[id] === false) return { status: tr("common.notInstalled"), tone: "off" };
  if (id === "shell") return { status: tr("app.pc"), tone: "neutral" };
  const quota = bestProviderQuota(quotas, id);
  if (id === "claude" && !quota?.account && quotas?.claude?.status === "loggedOut") return { status: tr("app.signedOut"), tone: "error" };
  const percent = Number(quota?.percent);
  if (quota && Number.isFinite(percent)) return { status: tr("app.leftSingular", Math.max(0, Math.round(percent))), tone: percent <= 0 ? "error" : percent < 20 ? "warn" : "ok" };
  return { status: tr("common.ready"), tone: "ok" };
}
