// SPDX-License-Identifier: AGPL-3.0-only
// Who outside the computer owner can write into an agent's conversation: "All my agents" never covers such an agent,
// it needs its own permission (or its project's). "webhook" | "comments" | "shared" | null.
export function createOutsideReach({ primaryProfileId, profileIds, sessionWritable, projectWritable, isStored, automations, commentWork }) {
  return (sessionId, entry) => {
    if (!entry) return null;
    if (entry.outsideInput) return entry.outsideInput;
    const ids = new Set([sessionId, entry.agentId, ...(entry.agentAliases || [])].filter(Boolean));
    const { agentIds, automationIds } = commentWork();
    if (agentIds.some((id) => ids.has(id))) return "comments";
    const rounds = new Set(automationIds);
    for (const task of automations()) {
      const isWebhook = task.trigger?.type === "webhook";
      if (!isWebhook && !rounds.has(task.id)) continue;
      if ([task.boundThread?.id, ...(task.runs || []).map((run) => run.thread?.id)].some((id) => id && ids.has(id))) return isWebhook ? "webhook" : "comments";
    }
    // An agent being created has no record yet: its project says who could write to it.
    const reaches = (profileId) => sessionWritable(profileId, sessionId) || (!isStored(sessionId) && Boolean(entry.projectId) && projectWritable(profileId, entry.projectId));
    return profileIds().some((profileId) => profileId !== primaryProfileId && reaches(profileId)) ? "shared" : null;
  };
}
