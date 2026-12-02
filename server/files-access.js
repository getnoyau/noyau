// SPDX-License-Identifier: AGPL-3.0-only
// Who reaches which folder of a project's shared Files. Project access covers every folder; a folder can also be shared
// on its own, and someone who only has that folder sees nothing else of the project.
import { accessLevel } from "./access-control.js";

export const filesSharingKey = (projectId, folder) => `files:${projectId}/${folder}`;

// ctx: { ownerId, viewerId, projectLevel, sharingOf(folder) }
export function fileFolderAccess(ctx, folder) {
  if (ctx.projectLevel) return ctx.projectLevel;
  if (!folder) return null;
  return accessLevel({ ownerId: ctx.ownerId, sharing: ctx.sharingOf(folder) }, ctx.viewerId);
}

// The listing this viewer may see, or null when nothing of the project is theirs to see.
export function scopedFilesListing(listing, ctx) {
  const folderAccess = Object.fromEntries(listing.folders.map((folder) => [folder, fileFolderAccess(ctx, folder)]).filter(([, level]) => level));
  if (ctx.projectLevel) {
    const sharing = ctx.projectLevel === "owner" ? Object.fromEntries(listing.folders.map((folder) => [folder, ctx.sharingOf(folder)]).filter(([, value]) => value)) : undefined;
    return { ...listing, access: ctx.projectLevel, scope: "project", folderAccess, ...(sharing ? { folderSharing: sharing } : {}) };
  }
  const allowed = Object.keys(folderAccess);
  if (!allowed.length) return null;
  const visible = new Set(allowed);
  return { files: listing.files.filter((file) => visible.has(file.folder)), folders: listing.folders.filter((folder) => visible.has(folder)), access: null, scope: "folders", folderAccess };
}
