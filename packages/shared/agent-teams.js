// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Team of an agent: set at creation, otherwise inferred from the name "Team·member" (Docs·writing, Docs·review).
export function agentTeam(session) {
  if (session?.team?.id) return { key: session.team.id, name: session.team.name || session.team.id };
  const match = /^(.{1,40}?)\s*·\s*(\S.*)$/.exec(String(session?.name || ""));
  return match ? { key: `name:${match[1].toLowerCase()}`, name: match[1] } : null;
}

export function memberLabel(session, team) {
  if (!team || session?.team?.id) return session?.name || "";
  return String(session?.name || "").replace(/^.{1,40}?\s*·\s*/, "");
}

// Keeps the original order; a team is grouped only if at least two members are in the list.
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
