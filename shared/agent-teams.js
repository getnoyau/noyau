// SPDX-License-Identifier: AGPL-3.0-only
// Équipe d'un agent : marquée à la création, sinon déduite du nom « Équipe·membre » (Docs·rédaction, Docs·relecture).
export function agentTeam(session) {
  if (session?.team?.id) return { key: session.team.id, name: session.team.name || session.team.id };
  const match = /^(.{1,40}?)\s*·\s*(\S.*)$/.exec(String(session?.name || ""));
  return match ? { key: `name:${match[1].toLowerCase()}`, name: match[1] } : null;
}

export function memberLabel(session, team) {
  if (!team || session?.team?.id) return session?.name || "";
  return String(session?.name || "").replace(/^.{1,40}?\s*·\s*/, "");
}

// Garde l'ordre d'origine ; une équipe n'est regroupée que si au moins deux membres sont dans la liste.
export function groupByTeam(sessions) {
  const counts = new Map();
  for (const session of sessions) { const team = agentTeam(session); if (team) counts.set(team.key, (counts.get(team.key) || 0) + 1); }
  const items = []; const groups = new Map();
  for (const session of sessions) {
    const team = agentTeam(session);
    if (!team || counts.get(team.key) < 2) { items.push({ session }); continue; }
    let group = groups.get(team.key);
    if (!group) { group = { team: { ...team, sessions: [] } }; groups.set(team.key, group); items.push(group); }
    group.team.sessions.push(session);
  }
  return items;
}
