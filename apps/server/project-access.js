// SPDX-License-Identifier: AGPL-3.0-only
// Who can reach which project and agent. Pure over its stores, so every rule is unit-tested outside the server.
import { accessLevel, canAccess, isShared, sharingFromLegacy } from "./access-control.js";

// sandboxed(profileId): whether that account's agents run inside bwrap. Without it, every agent counts as running on the host.
export function createProjectAccess({ projects, sessions, profiles, primaryProfileId, sandboxed = () => false }) {
  const ownerOf = (project) => project?.profileId || primaryProfileId();
  // An agent outside a project: its own sharing, or the legacy flag (everyone, write).
  const sessionResource = (session) => ({ ownerId: session.profileId, sharing: session.sharing || (session.shared === true ? { mode: "everyone", access: "write", users: [] } : null) });
  const resource = (project) => (project ? { ownerId: ownerOf(project), sharing: project.sharing } : null);

  // "owner" | "write" | "read" | null. An admin gets no implicit access to other people's projects.
  function projectAccessLevel(profileId, projectId) {
    if (!profileId || !profiles.isActive(profileId)) return null;
    return accessLevel(resource(projects.get(projectId)), profileId);
  }

  const projectVisible = (profileId, projectId) => Boolean(projectAccessLevel(profileId, projectId));
  const projectWritable = (profileId, projectId) => profiles.isActive(profileId) && canAccess(resource(projects.get(projectId)), profileId, "write");
  const projectOwned = (profileId, projectId) => Boolean(projects.get(projectId)?.profileId === profileId);

  function scopedProjects(profileId) {
    return Object.fromEntries(Object.entries(projects.all()).filter(([id]) => projectVisible(profileId, id)));
  }

  function ownedProjects(profileId) {
    return Object.entries(projects.all()).filter(([, project]) => ownerOf(project) === profileId);
  }

  // Other owners' projects this profile can reach, grouped by owner: their Todo lists stay with the owner.
  function foreignSharedProjects(profileId) {
    const byOwner = new Map();
    for (const [id, project] of Object.entries(projects.all())) {
      const owner = ownerOf(project);
      if (owner === profileId || !projectVisible(profileId, id)) continue;
      if (!byOwner.has(owner)) byOwner.set(owner, new Map());
      byOwner.get(owner).set(id, project);
    }
    return byOwner;
  }

  function sessionVisible(profileId, sessionId) {
    const session = sessions.get(sessionId);
    if (!session || !profileId || !profiles.isActive(profileId)) return false;
    if (session.profileId === profileId) return true;
    // Direct per-agent sharing grants access to this thread without sharing the whole project.
    if (session.sharing && accessLevel({ ownerId: session.profileId, sharing: session.sharing }, profileId)) return true;
    // A project agent follows the project's rights, not its old shared flag.
    if (session.projectId && projects.get(session.projectId)) return projectVisible(profileId, session.projectId);
    return Boolean(accessLevel(sessionResource(session), profileId));
  }

  function sessionWritable(profileId, sessionId) {
    const session = sessions.get(sessionId);
    if (!session || !profileId || !profiles.isActive(profileId)) return false;
    if (session.profileId === profileId) return true;
    // Noyau gave it this computer's screen for one job (a playbook run, a key): only its owner drives it until it is taken back.
    if (session.screenControl === true && session.screenControlRun && (session.profileId || primaryProfileId()) !== profileId) return false;
    if (profiles.can && !profiles.can(profileId, "fullAccess")) {
      // Driving an agent with full access = running without validation: you need that right yourself.
      if (session.permissionMode === "full" || session.yolo === true) return false;
      // An agent on the host runs whatever its driver types (shell, `!`, its own approvals, auto modes): host exec for a member.
      if (!sandboxed(session.profileId || primaryProfileId())) return false;
    }
    if (session.sharing && canAccess({ ownerId: session.profileId, sharing: session.sharing }, profileId, "write")) return true;
    if (session.projectId && projects.get(session.projectId)) return projectWritable(profileId, session.projectId);
    return canAccess(sessionResource(session), profileId, "write");
  }

  const sessionOwned = (profileId, sessionId) => Boolean(sessions.get(sessionId)?.profileId === profileId);

  // Legacy `shared: true` meant every other profile: the same people keep write access. `shared` stays as a mirror for older clients.
  async function migrateLegacySharing() {
    const ids = profiles.list().map((profile) => profile.id);
    const updates = Object.entries(projects.all()).filter(([, project]) => !project.sharing).map(([id, project]) => {
      const sharing = sharingFromLegacy(project.shared, ownerOf(project), ids);
      return [id, { ...project, sharing, shared: isShared(sharing) }];
    });
    if (updates.length) await projects.setMany(updates);
    return updates.length;
  }

  return { projectAccessLevel, projectVisible, projectWritable, projectOwned, scopedProjects, ownedProjects, foreignSharedProjects, sessionVisible, sessionWritable, sessionOwned, migrateLegacySharing };
}
