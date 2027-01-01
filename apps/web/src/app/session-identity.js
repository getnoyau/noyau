// SPDX-License-Identifier: AGPL-3.0-only
/** The agent an id names today: its own id, then its public identity or a former one. Never a name match. */
export function sessionByAnyId(sessions, id) {
  if (!id) return null;
  const own = sessions.find((session) => session.id === id);
  if (own) return own;
  const replacements = sessions.filter((session) => session.agentId === id || session.agentAliases?.includes(id) || session.migratedFrom === id);
  return replacements.length === 1 ? replacements[0] : null;
}
