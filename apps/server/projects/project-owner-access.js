// SPDX-License-Identifier: AGPL-3.0-only
// Private project tools (vault, playbooks, reviews) belong to the project's owner, even when the project is shared.
const UNKNOWN_CALLER = "Unknown calling agent. Run the command from a Noyau agent.";

function forbidden(message) {
  return Object.assign(new Error(message), { statusCode: 403 });
}

export class ProjectOwnerAccess {
  constructor({ projects, projectVisible, primaryProfileId, store }) {
    this.projects = projects;
    this.projectVisible = projectVisible;
    this.primaryProfileId = primaryProfileId;
    this.store = store;
  }

  ownedBy(project, profileId) {
    return Boolean(project) && (project.profileId || this.primaryProfileId) === profileId;
  }

  ownedProjects(profileId) {
    return Object.entries(this.projects.all()).filter(([, project]) => this.ownedBy(project, profileId)).map(([id, project]) => ({ id, name: project.name || id }));
  }

  // Returns the project id of the route when the caller owns it; a shared viewer gets 403, anyone else 404.
  requireOwner(request) {
    const id = request.params.id;
    const project = this.projects.get(id);
    if (this.ownedBy(project, request.profile.id)) return id;
    const visible = Boolean(project) && this.projectVisible(request.profile.id, id);
    throw Object.assign(new Error(visible ? "Only the project owner can open its vault." : "Project not found."), { statusCode: visible ? 403 : 404 });
  }

  // The agent named by x-noyau-caller; an agent holding its own token only speaks for itself.
  agentCaller(request) {
    const id = request.headers["x-noyau-caller"];
    if (request.agentSessionId && id !== request.agentSessionId) throw forbidden(UNKNOWN_CALLER);
    const meta = id ? this.store.get(id) : null;
    return { id, meta };
  }

  requireKnownAgent(meta) {
    if (!meta) throw forbidden(UNKNOWN_CALLER);
  }

  // The agent's project, when it belongs to the signed-in profile.
  callerProject(request, meta, noProjectMessage) {
    const project = meta?.projectId ? this.projects.get(meta.projectId) : null;
    if (!this.ownedBy(project, request.profile.id)) throw forbidden(noProjectMessage);
    return project;
  }
}
