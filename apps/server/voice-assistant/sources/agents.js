// SPDX-License-Identifier: AGPL-3.0-only
// The agents (conversations) the voice owner can see, with their state ("working" | "available" | "waiting") and project.
export const source = {
  name: "agents",
  create: (deps) => async () => {
    const owner = deps.owner?.();
    if (!owner) return [];
    return Object.entries(deps.store.all())
      .filter(([id, session]) => session?.name && deps.sessionVisible(owner, id))
      .map(([id, session]) => ({ id, name: session.name, state: session.agentState || "available", project: session.projectId ? deps.projects.get(session.projectId)?.name || null : null }));
  },
};
