// SPDX-License-Identifier: AGPL-3.0-only
// Who reaches which task or folder in someone else's Todo list. Folders are shared on their own (they and their sub-folders),
// project folders follow the project, and a task can still be shared with everyone or assigned to one profile.
import { accessLevel, strongestAccess } from "./access-control.js";

const ROOT = "root";

export function folderChain(folderId, folders) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain = [];
  const seen = new Set();
  for (let current = byId.get(folderId); current && !seen.has(current.id); current = current.parentId ? byId.get(current.parentId) : null) {
    seen.add(current.id);
    chain.push(current);
  }
  return chain;
}

const projectGrant = (level) => (level === "owner" ? "write" : level);
// A list owner cannot tag its own tasks onto a project it may not write (raw Markdown edits keep any projectId).
const projectGrantOf = (ctx, projectId) => (ctx.ownerWrites && !ctx.ownerWrites(projectId) ? null : projectGrant(ctx.projectLevel(projectId)));

// ctx: { ownerId, viewerId, folders, projectLevel(projectId), ownerWrites?(projectId), folderSharing(ownerId, folderId) }
export function folderAccessLevel(folderId, ctx) {
  if (ctx.ownerId === ctx.viewerId) return "owner";
  if (!folderId || folderId === ROOT) return null;
  const chain = folderChain(folderId, ctx.folders);
  if (!chain.length) return null;
  const projectId = chain.find((folder) => folder.projectId)?.projectId;
  const grants = chain.map((folder) => accessLevel({ ownerId: ctx.ownerId, sharing: ctx.folderSharing(ctx.ownerId, folder.id) }, ctx.viewerId));
  if (projectId) grants.push(projectGrantOf(ctx, projectId));
  return strongestAccess(...grants);
}

export function todoAccessLevel(todo, ctx) {
  if (!todo) return null;
  if (ctx.ownerId === ctx.viewerId) return "owner";
  // `shared: false` is every task's default, not a choice: a task follows its folder and project.
  const grants = [folderAccessLevel(todo.folderId, ctx)];
  if (todo.projectId) grants.push(projectGrantOf(ctx, todo.projectId));
  if (todo.assignee === ctx.viewerId) grants.push("write");
  if (todo.shared === true || todo.assignee === "all" || todo.assignee === "both") grants.push("write");
  return strongestAccess(...grants);
}

// Folders of another owner that the viewer reaches, re-rooted when their parent stays hidden.
export function visibleForeignFolders(ctx) {
  const out = [];
  for (const folder of ctx.folders) {
    if (folder.id === ROOT) continue;
    const access = folderAccessLevel(folder.id, ctx);
    if (access) out.push({ folder, access });
  }
  const ids = new Set(out.map((entry) => entry.folder.id));
  return out.map(({ folder, access }) => ({ ...folder, parentId: folder.parentId && ids.has(folder.parentId) ? folder.parentId : null, access }));
}

export function accessError(level, need = "write", notFound = "Introuvable.") {
  if (!level) return Object.assign(new Error(notFound), { statusCode: 404 });
  if (need === "write" && level === "read") return Object.assign(new Error("Accès en lecture seule."), { statusCode: 403 });
  return null;
}
