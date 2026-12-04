// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { sendStoredFile } from "../http/send-stored-file.js";
import { canThumbnail, projectFileThumbnail } from "../projects/file-thumbnails.js";
import { PROJECT_PATTERN } from "../projects/project-id.js";

const THUMBNAIL_CACHE = "private, max-age=86400";

// GET /api/projects/:id/files/:filename: a signed grant, the machine key for the primary profile's projects, or read access.
export function projectFileDownload({ dataDir, fileAccess, primaryProfileId, projectFilesService, projectVisible }) {
  async function allowed(request, response) {
    const { id, filename } = request.params;
    if (request.fileGrant) {
      if (request.fileGrant.projectId !== id || request.fileGrant.filename !== filename) {
        response.status(403).json({ error: "Invalid grant for this file." });
        return false;
      }
      // A grant lives an hour: a share revoked in the meantime closes it too.
      if (await fileAccess.grantStillReadable(request.fileGrant)) return true;
      response.status(404).end();
      return false;
    }
    if (request.masterAuthenticated && projectVisible(primaryProfileId, id)) return true;
    try {
      await fileAccess.requireFile(fileAccess.forRequest(request), filename, "read");
      return true;
    } catch {
      response.status(404).end();
      return false;
    }
  }

  return async function serveProjectFile(request, response, next) {
    try {
      if (!PROJECT_PATTERN.test(request.params.id)) return response.status(404).end();
      if (!(await allowed(request, response))) return;
      const { id, filename } = request.params;
      const filePath = await projectFilesService.getFilePath(id, filename);
      const stat = await fs.lstat(filePath);
      if (request.query.thumb === "1" && canThumbnail(filename, stat)) {
        const thumbPath = await projectFileThumbnail({ dataDir, projectId: id, filePath, filename, stat });
        if (thumbPath) {
          response.setHeader("Cache-Control", THUMBNAIL_CACHE);
          return response.sendFile(thumbPath, { headers: { "Content-Type": "image/webp" }, dotfiles: "allow", cacheControl: false });
        }
      }
      await sendStoredFile(request, response, filePath, filename);
    } catch (error) {
      next(error);
    }
  };
}
