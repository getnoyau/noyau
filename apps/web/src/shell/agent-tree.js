// SPDX-License-Identifier: AGPL-3.0-only
// Agents of one project as a tree of one level: an agent created by another one sits under it, a grandchild under the
// same first agent. `list` keeps its order. An agent whose creator is not in the list, or that would close a loop, stays flat.
export function agentTree(list) {
  const byId = new Map(list.map((session) => [session.id, session]));
  const firstOf = (session) => {
    const seen = new Set();
    let first = session;
    while (byId.has(first.creatorId) && !seen.has(first.id)) { seen.add(first.id); first = byId.get(first.creatorId); }
    return seen.has(first.id) ? session : first;
  };
  const children = new Map();
  const roots = [];
  for (const session of list) {
    const first = firstOf(session);
    if (first === session) roots.push(session);
    else children.set(first.id, [...(children.get(first.id) || []), session]);
  }
  return roots.map((session) => ({ session, children: children.get(session.id) || [] }));
}

const RECENT_SHOWN = 3;

// What a project shows at rest: every agent that is pinned, at work or on screen, then its latest others.
export function restingAgents(list, isBusy, recentShown = RECENT_SHOWN) {
  let recent = 0;
  return list.filter((session) => isBusy(session) || recent++ < recentShown);
}
