// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { withFileLock } from "./file-lock.js";
import { swallow } from "./observability.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

function sanitizeFilename(name) {
  const base = path.basename(String(name || "")).replace(/[/\\?%*:|"<>]/g, "_").trim();
  return base.slice(0, 150) || "fichier";
}

export class ProjectFilesService {
  constructor({ dataDir } = {}) {
    this.dataDir = path.resolve(dataDir || path.join(process.cwd(), ".data"));
    this.rootFilesDir = path.join(this.dataDir, "project-files");
    this.foldersDir = path.join(this.dataDir, "project-files-folders");
  }

  // Virtual folders: files stay flat on disk (preview, sharing, trash unchanged),
  // a per-project index only says which folder each one is filed in.
  foldersFile(projectId) {
    if (!projectId || !/^[a-z0-9_-]+$/i.test(projectId)) throw new Error("Invalid project ID.");
    return path.join(this.foldersDir, `${projectId}.json`);
  }

  async readFolders(projectId) {
    // Only a missing index means no folders: saving after a failed read would empty them all.
    const read = await readJsonFile(this.foldersFile(projectId), {});
    const value = read && typeof read === "object" ? read : {};
    return { folders: Array.isArray(value.folders) ? value.folders.filter((name) => typeof name === "string") : [], assign: value.assign && typeof value.assign === "object" ? value.assign : {} };
  }

  async writeFolders(projectId, value) {
    const file = this.foldersFile(projectId);
    await writeJsonAtomic(file, value, { newline: false, dirMode: 0o700 });
  }

  // One change of the index at a time: two agents filing at once would otherwise each save their own copy of it.
  async changeFolders(projectId, change) {
    return withFileLock(this.foldersFile(projectId), async () => {
      const state = await this.readFolders(projectId);
      const result = await change(state);
      if (result !== false) await this.writeFolders(projectId, state);
      return result;
    });
  }

  static folderName(name) {
    const value = String(name || "").replace(/[\/\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!value) throw new Error("Folder name is empty.");
    return value;
  }

  async createFolder(projectId, name) {
    const folder = ProjectFilesService.folderName(name);
    return this.changeFolders(projectId, (state) => {
      const existing = state.folders.find((item) => item.toLowerCase() === folder.toLowerCase());
      if (!existing) state.folders.push(folder);
      return existing || folder;
    });
  }

  // Deleting a folder deletes no file: they go back to the root.
  async deleteFolder(projectId, name) {
    return this.changeFolders(projectId, (state) => {
      state.folders = state.folders.filter((item) => item !== name);
      for (const [file, folder] of Object.entries(state.assign)) if (folder === name) delete state.assign[file];
      return true;
    });
  }

  async moveFile(projectId, filename, folder) {
    await this.getFilePath(projectId, filename);
    return this.changeFolders(projectId, (state) => {
      if (folder && !state.folders.includes(folder)) throw new Error("Folder not found.");
      if (folder) state.assign[filename] = folder; else delete state.assign[filename];
      return true;
    });
  }

  async folderOf(projectId, filename) {
    const state = await this.readFolders(projectId);
    const folder = state.assign[sanitizeFilename(filename)];
    return folder && state.folders.includes(folder) ? folder : null;
  }

  async listWithFolders(projectId) {
    const [files, stored] = await Promise.all([this.list(projectId), this.readFolders(projectId).catch(swallow("project-files.folders.read"))]);
    // Unreadable index: the files still show, without their folders, and nothing is written.
    const state = stored || { folders: [], assign: {} };
    const names = new Set(files.map((file) => file.name));
    if (Object.keys(state.assign).some((file) => !names.has(file))) await this.pruneFolders(projectId).catch(swallow("project-files.folders.prune"));
    const known = new Set(state.folders);
    return { files: files.map((file) => ({ ...file, folder: known.has(state.assign[file.name]) ? state.assign[file.name] : null })), folders: state.folders };
  }

  // Files are listed again under the lock: one just added and filed must keep its folder.
  pruneFolders(projectId) {
    return this.changeFolders(projectId, async (state) => {
      const names = new Set((await this.list(projectId)).map((file) => file.name));
      const gone = Object.keys(state.assign).filter((file) => !names.has(file));
      for (const file of gone) delete state.assign[file];
      return gone.length > 0;
    });
  }

  async ensureProjectDir(projectId) {
    if (!projectId || !/^[a-z0-9_-]+$/i.test(projectId)) {
      throw new Error("Invalid project ID.");
    }
    const dir = path.join(this.rootFilesDir, projectId);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  async list(projectId) {
    const dir = await this.ensureProjectDir(projectId);
    // Per-folder cache: an add, rename or delete changes the folder's mtime.
    const dirStat = await fs.stat(dir).catch(() => null);
    if (!dirStat) return [];
    this.listCache ||= new Map();
    const cached = this.listCache.get(projectId);
    if (cached && cached.mtimeMs === dirStat.mtimeMs && Date.now() - cached.at < 15_000) return cached.files;
    let entries = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const stats = await Promise.all(entries.filter((entry) => entry.isFile()).map(async (entry) => {
      const stat = await fs.lstat(path.join(dir, entry.name)).catch(() => null);
      return stat && { name: entry.name, size: stat.size, updatedAt: stat.mtime.toISOString(), extension: path.extname(entry.name).toLowerCase() };
    }));
    const files = stats.filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.listCache.set(projectId, { mtimeMs: dirStat.mtimeMs, at: Date.now(), files });
    return files;
  }

  async saveFile(projectId, { originalname, buffer }) {
    if (!buffer || !Buffer.isBuffer(buffer)) {
      throw new Error("Missing file content.");
    }
    // "wx": never write through a link that appeared in the meantime.
    return this.placeFile(projectId, originalname, (target) => fs.writeFile(target, buffer, { mode: 0o600, flag: "wx" }));
  }

  // For a file already on this machine (scripts/noyau-file.mjs), copied without loading it in memory.
  // `mayReplace(name)` decides whether a file already there is updated; otherwise the suffix rule applies.
  async copyFile(projectId, { originalname, source, mayReplace = async () => false }) {
    const existing = await this.getFilePath(projectId, originalname).catch(() => null);
    if (existing && await mayReplace(path.basename(existing))) {
      await fs.copyFile(source, existing);
      await fs.chmod(existing, 0o600).catch(swallow("project-files.chmod"));
      return { name: path.basename(existing), path: existing };
    }
    return this.placeFile(projectId, originalname, async (target) => {
      await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
      await fs.chmod(target, 0o600).catch(swallow("project-files.chmod"));
    });
  }

  // Never replaces a file: a name already taken, even by a broken link, gets a numbered suffix.
  // `write` must fail with EEXIST when its target exists, so two simultaneous deposits cannot share a name.
  async placeFile(projectId, originalname, write) {
    const dir = await this.ensureProjectDir(projectId);
    const wanted = sanitizeFilename(originalname);
    const ext = path.extname(wanted);
    const stem = path.basename(wanted, ext);
    let safeName = wanted;
    for (let counter = 1; ; counter += 1) {
      try {
        await write(path.join(dir, safeName));
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        safeName = `${stem}_${counter}${ext}`;
      }
    }
    const target = path.join(dir, safeName);
    const stat = await fs.lstat(target);
    return {
      name: safeName,
      size: stat.size,
      updatedAt: stat.mtime.toISOString(),
      extension: path.extname(safeName).toLowerCase(),
      path: target,
    };
  }

  async getFilePath(projectId, filename) {
    const dir = await this.ensureProjectDir(projectId);
    const safeName = sanitizeFilename(filename);
    const target = path.join(dir, safeName);
    const rel = path.relative(dir, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error("Access denied.");
    }
    let stat;
    try {
      // lstat: a symlink placed in the folder (by an agent) never leads outside the project.
      stat = await fs.lstat(target);
    } catch {
      throw new Error("File not found.");
    }
    if (!stat.isFile()) throw new Error("File not found.");
    return target;
  }

  async deleteFile(projectId, filename) {
    const target = await this.getFilePath(projectId, filename);
    await fs.unlink(target);
    return true;
  }
}
