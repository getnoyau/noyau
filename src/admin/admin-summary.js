// SPDX-License-Identifier: AGPL-3.0-only
// Calculs de la Vue d'ensemble, sans React ni i18n (testables sous Node).

// Plus petit quota restant par moteur : c'est lui qui bloquera en premier.
export function quotaSummary(quotas = {}) {
  const lowest = (windows) => {
    const values = (windows || []).map((item) => Number(item?.remainingPercent)).filter(Number.isFinite);
    return values.length ? Math.min(...values) : null;
  };
  const claudeWindows = [quotas?.claude?.fiveHour, quotas?.claude?.sevenDay, ...(quotas?.claudeAccounts || []).flatMap((account) => account?.windows || [])];
  return [
    { key: "claude", name: "Claude", remaining: lowest(claudeWindows) },
    { key: "codex", name: "Codex", remaining: lowest(quotas?.codex?.windows) },
    { key: "antigravity", name: "Antigravity", remaining: lowest(quotas?.antigravity?.windows) },
  ].filter((row) => row.remaining !== null);
}

export function accountSummary(users = []) {
  return {
    total: users.length,
    active: users.filter((user) => !user.disabled && !user.pending).length,
    admins: users.filter((user) => user.role === "admin" && !user.disabled).length,
    pending: users.filter((user) => user.pending).length,
    disabled: users.filter((user) => user.disabled).length,
  };
}

export function agentSummary(sessions = []) {
  const agents = sessions.filter((session) => session.assistant !== "shell" && !session.archived);
  return { total: agents.length, working: agents.filter((session) => session.agentStatus?.state === "working").length };
}

// Durée lisible : « 3 j 4 h », « 2 h 05 », « 12 min ».
export function formatUptime(ms) {
  const minutes = Math.max(0, Math.floor(Number(ms) / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} j ${hours} h`;
  if (hours) return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
  return `${minutes} min`;
}

export function diskSummary(disk) {
  if (!disk?.totalKb) return null;
  const percent = Math.round((disk.usedKb / disk.totalKb) * 100);
  return { percent, availableKb: disk.availableKb, totalKb: disk.totalKb, level: percent >= 90 ? "danger" : percent >= 75 ? "warn" : "ok" };
}

// Commande de sauvegarde du dossier de données (archive datée à côté du dossier).
export function backupCommand(dataDir) {
  if (!dataDir) return "";
  const clean = String(dataDir).replace(/\/+$/, "");
  const parent = clean.slice(0, clean.lastIndexOf("/")) || "/";
  const name = clean.slice(clean.lastIndexOf("/") + 1);
  const quote = (value) => (/^[\w./-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`);
  return `tar czf "noyau-sauvegarde-$(date +%F).tar.gz" -C ${quote(parent)} ${quote(name)}`;
}
