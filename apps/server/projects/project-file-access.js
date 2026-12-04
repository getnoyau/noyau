// SPDX-License-Identifier: AGPL-3.0-only
import { fileFolderAccess, filesSharingKey } from "../files-access.js";
import { PROJECT_PATTERN } from "./project-id.js";
import { accessError } from "../todo-access.js";

const NOT_FOUND = "Project not found.";

// Shared files of a project: project access covers everything, a single folder can also be shared on its own.
export class ProjectFileAccess {
  constructor({ projects, profileService, folderSharing, projectAccessLevel, projectFilesService, primaryProfileId }) {
    this.projects = projects;
    this.profileService = profileService;
    this.folderSharing = folderSharing;
    this.projectAccessLevel = projectAccessLevel;
    this.projectFilesService = projectFilesService;
    this.primaryProfileId = primaryProfileId;
  }

  context(projectId, viewerId) {
    const project = PROJECT_PATTERN.test(projectId) ? this.projects.get(projectId) : null;
    if (!project) throw Object.assign(new Error(NOT_FOUND), { statusCode: 404 });
    const isActive = this.profileService.isActive(viewerId);
    return {
      projectId,
      ownerId: project.profileId || this.primaryProfileId,
      viewerId,
      projectLevel: this.projectAccessLevel(viewerId, projectId),
      sharingOf: (folder) => (isActive ? this.folderSharing.get(filesSharingKey(projectId, folder)) : null),
    };
  }

  forRequest(request) {
    return this.context(request.params.id, request.profile.id);
  }

  requireFolder(context, folder, need) {
    const denied = accessError(fileFolderAccess(context, folder), need, NOT_FOUND);
    if (denied) throw denied;
  }

  async requireFile(context, filename, need) {
    const folder = await this.projectFilesService.folderOf(context.projectId, filename);
    this.requireFolder(context, folder, need);
  }

  // The grant's holder must still be an active account that may read the file now, not only when the grant was signed.
  async grantStillReadable(grant) {
    if (!this.profileService.isActive(grant.profileId)) return false;
    try {
      await this.requireFile(this.context(grant.projectId, grant.profileId), grant.filename, "read");
      return true;
    } catch {
      return false;
    }
  }
}
