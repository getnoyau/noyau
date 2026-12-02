// SPDX-License-Identifier: AGPL-3.0-only
// Organisation des fils (lot E) : un fil = un agent. Fonctions pures partagées serveur et interface.
// Champs stockés sur l'agent : favorite (épinglé), threadRank, settledAt, snoozedUntil, snoozedAt, autoSettle.

export const LANES = ["pinned", "active", "working", "snoozed", "settled"];
export const ATTENTION = ["waiting", "limited", "error"];
export const ORGANIZE_FIELDS = ["favorite", "threadRank", "settledAt", "snoozedUntil", "snoozedAt", "autoSettle"];

const time = (value) => (typeof value === "number" ? value : Date.parse(value || "")) || 0;

export function threadState(session) {
  const status = session?.agentStatus || {};
  if (status.subagents) return "working";
  return status.state || "available";
}

// Une demande du fondateur, une question ou une erreur réveille un fil en pause ou réglé.
export function threadLane(session, { now = Date.now(), interactedAt = 0, workingSection = true } = {}) {
  const state = threadState(session);
  const needsYou = ATTENTION.includes(state);
  const touched = time(interactedAt);
  if (session?.favorite) return "pinned";
  const snoozeEnd = time(session?.snoozedUntil);
  if (snoozeEnd > now && !needsYou && touched <= time(session?.snoozedAt)) return "snoozed";
  const settled = time(session?.settledAt);
  if (settled && !needsYou && state !== "working" && touched <= settled) return "settled";
  if (workingSection && state === "working") return "working";
  return "active";
}

const recency = (session, interactions) => Math.max(time(interactions?.[session.id]), time(session.activityAt), time(session.createdAt));

export function groupThreadLanes(sessions = [], { now = Date.now(), interactions = {}, workingSection = true } = {}) {
  const lanes = Object.fromEntries(LANES.map((lane) => [lane, []]));
  for (const session of sessions) lanes[threadLane(session, { now, interactedAt: interactions?.[session.id], workingSection })].push(session);
  const byRecency = (a, b) => recency(b, interactions) - recency(a, interactions);
  lanes.pinned.sort((a, b) => (rank(a) - rank(b)) || byRecency(a, b));
  lanes.active.sort(byRecency);
  lanes.working.sort(byRecency);
  lanes.snoozed.sort((a, b) => time(a.snoozedUntil) - time(b.snoozedUntil));
  lanes.settled.sort((a, b) => time(b.settledAt) - time(a.settledAt));
  return lanes;
}

const rank = (session) => (Number.isFinite(Number(session?.threadRank)) && session.threadRank !== null ? Number(session.threadRank) : Number.MAX_SAFE_INTEGER);

export function organizeSnapshot(session = {}) {
  return Object.fromEntries(ORGANIZE_FIELDS.map((field) => [field, field === "favorite" ? Boolean(session[field]) : session[field] ?? null]));
}

// Applique une action d'organisation ; renvoie seulement les champs modifiés (pour l'annulation).
export function applyThreadAction(current = {}, action = {}, now = Date.now(), siblings = []) {
  const iso = new Date(now).toISOString();
  switch (action.type) {
    case "pin": {
      const top = Math.min(0, ...siblings.filter((item) => item.favorite).map(rank).filter(Number.isFinite));
      return { favorite: true, threadRank: top - 1, settledAt: null, snoozedUntil: null, snoozedAt: null };
    }
    case "unpin": return { favorite: false, threadRank: null };
    case "settle": return { settledAt: iso, snoozedUntil: null, snoozedAt: null, favorite: false };
    case "unsettle": return { settledAt: null };
    case "snooze": {
      const until = time(action.until);
      if (!(until > now)) throw new Error("Choisis une heure à venir.");
      return { snoozedUntil: new Date(until).toISOString(), snoozedAt: iso, settledAt: null, favorite: false };
    }
    case "wake": return { snoozedUntil: null, snoozedAt: null, settledAt: null };
    case "auto-settle": return { autoSettle: action.mode === "never" ? "never" : null };
    case "rank": return { threadRank: Number(action.rank) || 0 };
    case "restore": return Object.fromEntries(ORGANIZE_FIELDS.filter((field) => field in (action.snapshot || {})).map((field) => [field, action.snapshot[field]]));
    default: throw new Error("Action inconnue.");
  }
}

export function previousFields(current = {}, changes = {}) {
  return Object.fromEntries(Object.keys(changes).map((field) => [field, field === "favorite" ? Boolean(current[field]) : current[field] ?? null]));
}

// Règles automatiques : un fil inactif depuis N jours est réglé, sauf épinglé, au travail, en attente, en pause ou exempté.
export function autoSettleCandidates(sessions = [], { days = 7, now = Date.now() } = {}) {
  if (!(Number(days) > 0)) return [];
  const limit = now - Number(days) * 86_400_000;
  return sessions.filter((session) => {
    if (session.favorite || session.autoSettle === "never" || session.settledAt) return false;
    if (time(session.snoozedUntil) > now) return false;
    const state = threadState(session);
    if (state === "working" || ATTENTION.includes(state)) return false;
    if (session.autonomy?.enabled) return false;
    return Math.max(time(session.activityAt), time(session.createdAt)) < limit;
  }).map((session) => session.id);
}

export function expiredSnoozes(sessions = [], now = Date.now()) {
  return sessions.filter((session) => session.snoozedUntil && time(session.snoozedUntil) <= now).map((session) => session.id);
}

// Plage contiguë pour « glisser pour régler » : de l'ancre à la cible dans l'ordre affiché.
export function rangeBetween(ids = [], from, to) {
  const start = ids.indexOf(from);
  const end = ids.indexOf(to);
  if (start < 0 || end < 0) return [];
  return ids.slice(Math.min(start, end), Math.max(start, end) + 1);
}
