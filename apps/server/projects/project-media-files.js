// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The images and videos of a project's shared Files, for plugins granted projects:files. Read only: a plugin names a file
// of the listing its account may see, and gets a small image of it or a copy of its own, never a path.
import path from "node:path";
import fs from "node:fs/promises";
import { DEVICE_FILE_LIMITS } from "../../../packages/shared/plugin-manifest.js";
import { scopedFilesListing } from "../files-access.js";
import { sniffMedia } from "../plugins/files.js";
import { openConfined } from "../safe-file.js";
import { projectFileThumbnail } from "./file-thumbnails.js";

// A first sort by name, so a folder of documents is not opened file by file. The type given comes from the bytes.
const EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".m4v", ".mov", ".webm"]);
const HEAD_BYTES = 64;
const PAGE_DEFAULT = 60;
const PAGE_MAX = 100;
const SEARCH_MAX = 100;

// The code is what a plugin receives with the message.
const fail = (/** @type {string} */ message, statusCode = 404) => Object.assign(new Error(message), { statusCode, code: statusCode === 413 ? "too-large" : "not-found" });
const GONE = "This file is no longer in the project's files.";
const limitOf = (/** @type {string} */ type) => DEVICE_FILE_LIMITS[type.startsWith("image/") ? "image" : "video"];

/** @param {{ fileAccess: any, projectFilesService: any, dataDir: string }} deps */
export function createProjectMediaFiles({ fileAccess, projectFilesService, dataDir }) {
  // Everything starts here: only the files this account may read, and only those the listing names.
  async function readable(/** @type {string} */ projectId, /** @type {string} */ viewerId) {
    const context = fileAccess.context(String(projectId), viewerId);
    const listing = scopedFilesListing(await projectFilesService.listWithFolders(context.projectId), context);
    if (!listing) throw fail("Project not found.");
    return listing.files.filter((/** @type {any} */ file) => EXTENSIONS.has(file.extension));
  }

  // Opened without following a link, and checked to be that file of that folder. The caller closes the handle.
  async function openMedia(/** @type {string} */ projectId, /** @type {string} */ name) {
    const file = await projectFilesService.getFilePath(projectId, name).catch(() => null);
    const opened = file && await openConfined(file, [path.dirname(file)]);
    if (!opened) return null;
    const head = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await opened.handle.read(head, 0, HEAD_BYTES, 0).catch(() => ({ bytesRead: 0 }));
    const type = bytesRead >= 12 ? sniffMedia(head) : null;
    if (type) return { ...opened, file, type };
    await opened.handle.close().catch(() => {});
    return null;
  }

  async function chosen(/** @type {string} */ projectId, /** @type {string} */ viewerId, /** @type {string} */ name) {
    const known = (await readable(projectId, viewerId)).some((/** @type {any} */ file) => file.name === name);
    const media = known ? await openMedia(projectId, name) : null;
    if (!media) throw fail(GONE);
    return media;
  }

  return {
    /** Newest first. `next` is the offset of the following page, null on the last one. @param {string} projectId @param {string} viewerId @param {{ search?: string, offset?: number, limit?: number }} [page] */
    async list(projectId, viewerId, { search = "", offset = 0, limit = PAGE_DEFAULT } = {}) {
      const wanted = String(search).slice(0, SEARCH_MAX).trim().toLowerCase();
      const files = (await readable(projectId, viewerId)).filter((/** @type {any} */ { name }) => name.toLowerCase().includes(wanted));
      const start = Math.max(0, Math.trunc(Number(offset)) || 0);
      const end = start + Math.min(PAGE_MAX, Math.max(1, Math.trunc(Number(limit)) || PAGE_DEFAULT));
      const shown = await Promise.all(files.slice(start, end).map(async (/** @type {any} */ { name, size, updatedAt, folder }) => {
        const media = await openMedia(projectId, name);
        await media?.handle.close().catch(() => {});
        return media && { name, type: media.type, size, updatedAt, folder, tooLarge: size > limitOf(media.type) };
      }));
      return { files: shown.filter(Boolean), next: end < files.length ? end : null, limits: DEVICE_FILE_LIMITS };
    },

    /** An image as a small WebP; null for a video, which nothing decodes on the server. @param {string} projectId @param {string} viewerId @param {string} name */
    async thumbnail(projectId, viewerId, name) {
      const media = await chosen(projectId, viewerId, name);
      await media.handle.close().catch(() => {});
      if (!media.type.startsWith("image/") || media.stat.size > DEVICE_FILE_LIMITS.image) return { name, data: null };
      const thumb = await projectFileThumbnail({ dataDir, projectId, filePath: media.file, filename: name, stat: media.stat });
      return { name, data: thumb ? `data:image/webp;base64,${(await fs.readFile(thumb)).toString("base64")}` : null };
    },

    /** The bytes of one file. The caller reads the stream to its end or destroys it. @param {string} projectId @param {string} viewerId @param {string} name */
    async open(projectId, viewerId, name) {
      const { handle, stat, type } = await chosen(projectId, viewerId, name);
      if (stat.size > limitOf(type)) {
        await handle.close().catch(() => {});
        throw fail(`This ${type.startsWith("image/") ? "image" : "video"} is too large (at most ${limitOf(type) / 1_000_000} MB).`, 413);
      }
      return { stream: handle.createReadStream({ start: 0 }), size: stat.size };
    },
  };
}
