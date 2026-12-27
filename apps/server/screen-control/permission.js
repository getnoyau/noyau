// SPDX-License-Identifier: AGPL-3.0-only
// Who let an agent use the computer's screen: "agent" (its own setting), "project", "all" (the owner's "All my agents"
// setting), or null (off, the default). The agent's own setting wins, so one agent stopped there stays stopped.
// isOutside(): people other than the owner can write to it; "all" never covers such an agent.
export function screenPermission(entry, project, primaryProfileId, { allAgents = false, isOutside = () => false } = {}) {
  const isOwners = (item) => Boolean(item) && (item.profileId || primaryProfileId) === primaryProfileId;
  if (!isOwners(entry) || entry.assistant === "shell") return null;
  if (typeof entry.screenControl === "boolean") return entry.screenControl ? "agent" : null;
  if (isOwners(project) && project.screenControl === true) return "project";
  return allAgents && !isOutside() ? "all" : null;
}

// What a playbook's Launch gives and takes back. `screenControlRun` names the run that gave the permission: any choice
// made by a person clears it, so what they set, or what was already there, is never removed.
export function screenGrants({ get, set, allows }) {
  const givenBy = (id, runId) => { const entry = get(id); return entry?.screenControl === true && entry.screenControlRun === runId ? entry : null; };
  return {
    // null: the person stopped this agent, or it can never have the screen. given: this call turned it on.
    async allow(id, runId) {
      const entry = get(id);
      if (!entry || entry.screenControl === false) return null;
      if (allows(entry, id)) return { given: false };
      if (!allows({ ...entry, screenControl: true }, id)) return null;
      await set(id, { ...entry, screenControl: true, screenControlRun: runId });
      return { given: true };
    },
    // An agent Launch has just started with the permission.
    async mark(id, runId) {
      const entry = get(id);
      if (entry?.screenControl === true) await set(id, { ...entry, screenControlRun: runId });
    },
    async handOver(id, fromRunId, toRunId) {
      const entry = givenBy(id, fromRunId);
      if (entry) await set(id, { ...entry, screenControlRun: toRunId });
      return Boolean(entry);
    },
    // Removed, not set to false: false means the person stopped this agent.
    async takeBack(id, runId) {
      const entry = givenBy(id, runId);
      if (!entry) return false;
      const { screenControl: _given, screenControlRun: _by, ...rest } = entry;
      await set(id, rest);
      return true;
    },
  };
}
