// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";

// Self-deletion (App Store 5.1.1(v)): the account's agents, archives, projects and tasks go with it.
// An admin removing a member keeps that data (profileService.remove); only the person leaving erases it.
export async function eraseProfileData(profileId, { store, projects, archives, stopAgent, forgetProject = async () => {}, profilesDir, log = console }) {
  if (!profileId) throw new Error("profileId required");
  const agents = Object.entries(store.all()).filter(([, entry]) => entry?.profileId === profileId).map(([id]) => id);
  for (const id of agents) await stopAgent(id).catch((error) => log.warn(`Erase account ${profileId}: agent ${id}: ${error.message}`));
  for (const archive of await archives.list({ profileId })) await archives.remove(archive.id);
  const owned = Object.entries(projects.all()).filter(([, project]) => project?.profileId === profileId).map(([id]) => id);
  for (const id of owned) {
    // Other people's agents filed under a removed project stay, unfiled, as the project delete route does.
    for (const [sessionId, entry] of Object.entries(store.all())) if (entry?.projectId === id) await store.set(sessionId, { ...entry, projectId: null });
    const project = projects.get(id);
    await projects.remove(id);
    await Promise.resolve(forgetProject(id, project)).catch((error) => log.warn(`Erase account ${profileId}: project ${id}: ${error.message}`));
  }
  // The profile folder holds its task list (TO DO.md) and per-account files; the id itself stays retired.
  const folder = path.resolve(profilesDir, profileId);
  if (path.dirname(folder) === path.resolve(profilesDir)) await fs.rm(folder, { recursive: true, force: true });
  return { agents: agents.length, projects: owned.length };
}
