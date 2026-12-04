// SPDX-License-Identifier: AGPL-3.0-only
// Heure relative compacte des lignes de fil : « maintenant », « 4 min », « 2 h », « 3 j », puis la date courte.
const FRENCH = { now: "maintenant", minute: "min", hour: "h", day: "j" };
export function compactRelativeTime(value, now = Date.now(), locale = "fr-FR", units = FRENCH) {
  const time = typeof value === "number" ? value : Date.parse(value || "");
  if (!Number.isFinite(time) || time <= 0) return "";
  const minutes = Math.floor(Math.max(0, now - time) / 60000);
  if (minutes < 1) return units.now;
  if (minutes < 60) return `${minutes} ${units.minute}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${units.hour}`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ${units.day}`;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(time));
}

// État affiché d'un agent : un sous-agent au travail compte comme « au travail », une hibernation comme « en veille ».
export function sessionState(session) {
  const status = session?.agentStatus || {};
  if (status.subagents) return "working";
  if (status.hibernated && (!status.state || status.state === "available")) return "asleep";
  return status.state || "available";
}

export const ATTENTION_STATES = ["waiting", "limited", "error"];
