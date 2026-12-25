// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { createRouter } from "./router.js";
import { normalizeSharing } from "../access-control.js";
import { createProjectFileGrant } from "../build-grant.js";
import { recordFileDelivery } from "../file-deliveries.js";
import { fileFolderAccess, filesSharingKey, scopedFilesListing } from "../files-access.js";
import { swallow } from "../observability.js";

export function projectFileRoutes({ adminShareList, agentCommunication, announceShares, buildGrantSecret, dataDir, fileAccess, fileSortService, fileUpload, folderSharing, primaryProfileId, profileService, projectFilesService, projectVisible, projects, requireProject, serveProjectFile, store }) {
  const router = createRouter();
  // Trash for one or more hand-picked files; each name needs write access.
  router.post("/api/projects/:id/files/trash", async (request, response, next) => {
    try {
      const names = Array.isArray(request.body?.names) ? request.body.names.map(String) : [];
      if (!names.length) return response.status(400).json({ error: "No files to delete." });
      const context = fileAccess.forRequest(request);
      for (const name of names) await fileAccess.requireFile(context, name, "write");
      const result = await fileSortService.trashByUser(request.params.id, names);
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files/trash/:trashId/restore", async (request, response, next) => {
    try {
      requireProject(request, "write");
      response.json(await fileSortService.restore(request.params.id, request.params.trashId));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/files/trash/:trashId", async (request, response, next) => {
    try {
      requireProject(request, "write");
      response.json(await fileSortService.deleteForever(request.params.id, request.params.trashId));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/files/trash", async (request, response, next) => {
    try {
      requireProject(request, "write");
      response.json(await fileSortService.emptyTrash(request.params.id));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/files/shared-folders", (request, response) => {
    const viewerId = request.profile.id;
    const folders = [];
    if (profileService.isActive(viewerId)) {
      for (const [key, sharing] of Object.entries(folderSharing.all())) {
        const match = /^files:(project-[a-z0-9]+-[a-f0-9]{6})\/(.+)$/.exec(key);
        const project = match && projects.get(match[1]);
        if (!project || projectVisible(viewerId, match[1])) continue;
        const ownerId = project.profileId || primaryProfileId;
        const access = fileFolderAccess({ ownerId, viewerId, projectLevel: null, sharingOf: () => sharing }, match[2]);
        if (access) folders.push({ projectId: match[1], projectName: project.name, folder: match[2], access, ownerProfileId: ownerId, ownerName: profileService.get(ownerId)?.name || null });
      }
    }
    response.json({ folders });
  });

  router.get("/api/projects/:id/files", async (request, response, next) => {
    try {
      const ctx = fileAccess.forRequest(request);
      const listing = scopedFilesListing(await projectFilesService.listWithFolders(request.params.id), ctx);
      if (!listing) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      response.json(listing);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files", fileUpload.single("file"), async (request, response, next) => {
    try {
      const ctx = fileAccess.forRequest(request);
      const folder = request.body?.folder ? String(request.body.folder) : null;
      fileAccess.requireFolder(ctx, folder, "write");
      if (!request.file) throw new Error("File missing.");
      // Someone with a single shared folder uploads only into it: a vanished folder does not send the file to the root.
      if (folder && !ctx.projectLevel && !(await projectFilesService.readFolders(request.params.id)).folders.includes(folder)) throw Object.assign(new Error("Folder not found."), { statusCode: 404 });
      const file = await projectFilesService.saveFile(request.params.id, {
        originalname: request.file.originalname,
        buffer: request.file.buffer,
      });
      await fileSortService.markFounder(request.params.id, file.name).catch(swallow("fileSort.markFounder"));
      if (folder) await projectFilesService.moveFile(request.params.id, file.name, folder).catch(swallow("files.moveFile"));
      // A sandboxed agent uploads through here: its reply shows the file as an attachment.
      if (request.agentSessionId) await recordFileDelivery(dataDir, store.get(request.agentSessionId)?.agentId || request.agentSessionId, { projectId: request.params.id, name: file.name, size: request.file.size, extension: path.extname(file.name).toLowerCase(), at: new Date().toISOString() }).catch(swallow("files.recordDelivery"));
      response.status(201).json({ file });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files/folders", async (request, response, next) => {
    try {
      fileAccess.requireFolder(fileAccess.forRequest(request), null, "write");
      const folder = await projectFilesService.createFolder(request.params.id, request.body?.name);
      response.status(201).json({ folder });
    } catch (error) { next(error); }
  });
  router.delete("/api/projects/:id/files/folders/:folder", async (request, response, next) => {
    try {
      fileAccess.requireFolder(fileAccess.forRequest(request), null, "write");
      await projectFilesService.deleteFolder(request.params.id, request.params.folder);
      await folderSharing.remove(filesSharingKey(request.params.id, request.params.folder));
      response.json({ ok: true });
    } catch (error) { next(error); }
  });
  // Sharing a files folder with specific users is reserved to the project's owner.
  router.put("/api/projects/:id/files/folders/:folder/sharing", async (request, response, next) => {
    try {
      const ctx = fileAccess.forRequest(request);
      if (ctx.projectLevel !== "owner") throw Object.assign(new Error(ctx.projectLevel ? "Only the project owner can share its folders." : "Project not found."), { statusCode: ctx.projectLevel ? 403 : 404 });
      const { folders } = await projectFilesService.readFolders(request.params.id);
      if (!folders.includes(request.params.folder)) throw Object.assign(new Error("Folder not found."), { statusCode: 404 });
      const sharing = normalizeSharing(request.body?.sharing, { ownerId: ctx.ownerId, knownProfile: (id) => Boolean(profileService.get(id)) });
      const key = filesSharingKey(request.params.id, request.params.folder);
      const before = await adminShareList();
      if (sharing.mode === "private") await folderSharing.remove(key);
      else await folderSharing.set(key, sharing);
      response.json({ folder: request.params.folder, sharing });
      announceShares(before);
    } catch (error) { next(error); }
  });
  router.post("/api/projects/:id/files/move", async (request, response, next) => {
    try {
      const ctx = fileAccess.forRequest(request);
      await fileAccess.requireFile(ctx, String(request.body?.filename || ""), "write");
      fileAccess.requireFolder(ctx, request.body?.folder ? String(request.body.folder) : null, "write");
      await projectFilesService.moveFile(request.params.id, String(request.body?.filename || ""), request.body?.folder ? String(request.body.folder) : null);
      response.json({ ok: true });
    } catch (error) { next(error); }
  });
  router.get("/api/projects/:id/files/:filename", serveProjectFile);

  router.get("/api/projects/:id/files/:filename/grant", async (request, response, next) => {
    try {
      try { await fileAccess.requireFile(fileAccess.forRequest(request), request.params.filename, "read"); } catch { return response.status(404).end(); }
      const grant = createProjectFileGrant(buildGrantSecret, {
        projectId: request.params.id,
        filename: request.params.filename,
        profileId: request.profile.id,
      });
      response.json({
        grant,
        downloadUrl: `/download/project-file/${encodeURIComponent(grant)}/${encodeURIComponent(request.params.filename)}`,
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/files/:filename", async (request, response, next) => {
    try {
      await fileAccess.requireFile(fileAccess.forRequest(request), request.params.filename, "write");
      await projectFilesService.deleteFile(request.params.id, request.params.filename);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/files/tell-agent", async (request, response, next) => {
    try {
      requireProject(request, "write");
      const targetAgent = String(request.body?.agentId || request.body?.agentName || "").trim();
      const action = String(request.body?.action || "share"); // "share" or "request_upload"
      const filename = String(request.body?.filename || "").trim();
      const userPrompt = String(request.body?.prompt || "").trim();
      const project = projects.get(request.params.id);
      const projectName = project?.name || "this project";
      const dir = await projectFilesService.ensureProjectDir(request.params.id);

      let message = "";
      if (action === "request_upload") {
        message = `[Shared file request]: The user asks you to create or upload a file to the shared folder for “${projectName}”.\n` +
          `Project shared folder: ${dir}\n` +
          (userPrompt ? `Instructions: ${userPrompt}\n` : "") +
          `Place the files directly in this folder so the user can download them immediately and the rest of Noyau can access them.`;
      } else {
        message = `[Shared file]: A file is available in the shared folder for “${projectName}”.\n` +
          `Folder path: ${dir}\n` +
          (filename ? `File: ${filename} (full path: ${path.join(dir, filename)})\n` : "") +
          (userPrompt ? `User instructions: ${userPrompt}\n` : "You can read this file or use it as a reference for your work.");
      }

      const result = await agentCommunication.send(targetAgent, {
        message,
        callerName: "Noyau Shared Files",
        profileId: request.profile.id,
        byPerson: !request.agentSessionId,
      });
      response.json({ ok: true, result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
