// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { leaveSharing } from "../access-control.js";
import { sharesFor } from "../shared-with-me.js";
import { ROOT_FOLDER } from "../todo-service.js";

// Partagés avec moi / par moi : chacun ne voit que ce qui le concerne ; seul le propriétaire retire une personne de son partage.
export function shareRoutes({ profileService, projects, ownedProjects, projectFilesService, folderSharing, todosView, notes, adminAllShares, adminRevokeShare }) {
  const router = express.Router();
  const mySharesOptions = { isActive: (id) => profileService.isActive(id), nameOf: (id) => profileService.get(id)?.name || id };
  router.get("/api/shareable", async (request, response, next) => {
    try {
      const owner = request.profile.id;
      const mine = ownedProjects(owner);
      const items = mine.map(([id, project]) => ({ kind: "project", key: id, projectId: id, label: project.name || id, sharing: project.sharing }));
      for (const [id, project] of mine) {
        const { folders } = await projectFilesService.readFolders(id);
        for (const folder of folders) items.push({ kind: "files-folder", key: `files:${id}/${folder}`, projectId: id, folder, label: `${project.name} / ${folder}`, sharing: folderSharing.get(`files:${id}/${folder}`) });
      }
      const view = await todosView(request.profile);
      for (const folder of view.folders) if (folder.id !== ROOT_FOLDER && !folder.ownerProfileId) items.push({ kind: "todo-folder", key: `todo:${owner}/${folder.id}`, folder: folder.id, label: folder.name, sharing: folder.sharing });
      for (const note of Object.values(notes.notes.all())) if (note.ownerId === owner && !note.trashedAt) items.push({ kind: "note", key: note.id, label: note.title || note.id, sharing: note.sharing });
      for (const notebook of Object.values(notes.notebooks.all())) if (notebook.ownerId === owner && !notebook.personal && !notebook.projectId) items.push({ kind: "notebook", key: notebook.id, label: notebook.name, sharing: notebook.sharing });
      response.json({ items });
    } catch (error) { next(error); }
  });
  router.get("/api/shares", async (request, response, next) => {
    try { response.json(sharesFor(await adminAllShares(), request.profile.id, mySharesOptions)); } catch (error) { next(error); }
  });
  router.delete("/api/shares", async (request, response, next) => {
    try {
      const { kind, key, userId } = request.body || {};
      const share = sharesFor(await adminAllShares(), request.profile.id, mySharesOptions).byMe.find((item) => item.kind === kind && item.key === key);
      if (!share || !share.users.some((user) => user.id === userId)) throw Object.assign(new Error("Partage introuvable."), { statusCode: 404 });
      await adminRevokeShare({ kind, key, userId });
      response.json(sharesFor(await adminAllShares(), request.profile.id, mySharesOptions));
    } catch (error) { next(error); }
  });

  // Le destinataire quitte un partage : il n'y a plus accès et il disparaît de sa vue Partages.
  router.post("/api/shares/leave", async (request, response, next) => {
    try {
      const { kind, key } = request.body || {};
      const share = sharesFor(await adminAllShares(), request.profile.id, mySharesOptions).withMe.find((item) => item.kind === kind && item.key === key);
      if (!share) throw Object.assign(new Error("Partage introuvable."), { statusCode: 404 });
      if (kind === "project") {
        const project = projects.get(key);
        const sharing = leaveSharing(project?.sharing, request.profile.id);
        if (sharing) await projects.set(key, { ...project, sharing, shared: sharing.mode !== "private", updatedAt: new Date().toISOString() });
      } else if (kind === "note" || kind === "notebook") {
        const noteStore = kind === "note" ? notes.notes : notes.notebooks;
        const item = noteStore.get(key);
        const sharing = leaveSharing(item?.sharing, request.profile.id);
        if (sharing) await noteStore.set(key, { ...item, sharing });
      } else {
        const sharing = leaveSharing(folderSharing.get(key), request.profile.id);
        if (sharing?.mode === "private") await folderSharing.remove(key);
        else if (sharing) await folderSharing.set(key, sharing);
      }
      response.json(sharesFor(await adminAllShares(), request.profile.id, mySharesOptions));
    } catch (error) { next(error); }
  });
  return router;
}
