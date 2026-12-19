// SPDX-License-Identifier: AGPL-3.0-only
// Who let an agent use the computer's screen: "agent" (its own setting), "project", or null (off, the default).
// The agent's own setting wins, so one agent stopped in an allowed project stays stopped.
export function screenPermission(entry, project, primaryProfileId) {
  const isOwners = (item) => Boolean(item) && (item.profileId || primaryProfileId) === primaryProfileId;
  if (!isOwners(entry) || entry.assistant === "shell") return null;
  if (typeof entry.screenControl === "boolean") return entry.screenControl ? "agent" : null;
  return isOwners(project) && project.screenControl === true ? "project" : null;
}
