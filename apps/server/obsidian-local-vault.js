// SPDX-License-Identifier: AGPL-3.0-only
// Vault on the server's disk: listing, confined reads and atomic writes, trash in <vault>/.trash.
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { isTracked, vaultPath } from "./obsidian-markdown.js";

export const MAX_VAULT_FILES = 20_000;
const TRASH_PREFIX = ".trash/";

export function fail(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// Also right for a parent ending in a separator (the disk root).
export function inside(child, parent) {
  return child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);
}

async function lstatOrNull(file) {
  return fsp.lstat(file).catch(() => null);
}

export class LocalVault {
  constructor(root) {
    this.root = root;
  }

  // Symbolic link: followed only toward a file that stayed inside the vault.
  async linkedFileStat(full) {
    const real = await fsp.realpath(full).catch(() => null);
    if (!real || !inside(real, this.root)) return null;
    const stat = await fsp.stat(real).catch(() => null);
    return stat?.isFile() ? stat : null;
  }

  async entries() {
    const found = [];
    const walk = async (dir, rel) => {
      for (const item of await fsp.readdir(dir, { withFileTypes: true })) {
        if (item.name.startsWith(".") || item.name === "node_modules") continue;
        const full = path.join(dir, item.name);
        const relative = rel ? `${rel}/${item.name}` : item.name;
        if (item.isDirectory()) {
          await walk(full, relative);
          continue;
        }
        let stat = null;
        if (item.isSymbolicLink()) stat = await this.linkedFileStat(full);
        else if (item.isFile()) stat = await fsp.stat(full);
        if (!stat || !isTracked(relative)) continue;
        found.push({ path: relative, mtime: Math.round(stat.mtimeMs), size: stat.size });
        if (found.length > MAX_VAULT_FILES) throw fail("Vault too large.", 413);
      }
    };
    await walk(this.root, "");
    return found;
  }

  // Folder by folder: no folder created through a symbolic link that leaves the vault.
  async ensureFolders(parts) {
    let current = this.root;
    for (const part of parts) {
      current = path.join(current, part);
      const stat = await lstatOrNull(current);
      if (!stat) {
        await fsp.mkdir(current).catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
        continue;
      }
      if (stat.isSymbolicLink()) {
        const real = await fsp.realpath(current).catch(() => null);
        if (!real || !inside(real, this.root)) throw fail("Path outside vault refused.", 403);
      } else if (!stat.isDirectory()) {
        throw fail("Vault path refused.");
      }
    }
  }

  // Absolute path of a vault file, its folders created; refused outside the vault or on a symbolic link.
  async target(rel, { allowTrash = false } = {}) {
    const isTrash = allowTrash && rel.startsWith(TRASH_PREFIX);
    const clean = isTrash ? `${TRASH_PREFIX}${vaultPath(rel.slice(TRASH_PREFIX.length))}` : vaultPath(rel);
    if (!clean || clean.endsWith("/null")) throw fail("Vault path refused.");
    const parts = clean.split("/");
    const full = path.join(this.root, ...parts);
    await this.ensureFolders(parts.slice(0, -1));
    const parent = await fsp.realpath(path.dirname(full));
    if (!inside(parent, this.root)) throw fail("Path outside vault refused.", 403);
    const existing = await lstatOrNull(full);
    if (existing?.isSymbolicLink()) throw fail("Writing to a symlink is not allowed.", 403);
    return full;
  }

  async read(rel) {
    const full = await this.target(rel);
    return fsp.readFile(full);
  }

  async attachmentFolder() {
    const config = await fsp.readFile(path.join(this.root, ".obsidian", "app.json"), "utf8").catch(() => null);
    if (!config) return "/";
    try {
      return JSON.parse(config).attachmentFolderPath ?? "/";
    } catch {
      return "/";
    }
  }

  // Atomic write: hidden temporary file in the same folder, then rename.
  async write(rel, data) {
    const full = await this.target(rel);
    const tmpFile = path.join(path.dirname(full), `.${path.basename(full)}.noyau-${crypto.randomBytes(4).toString("hex")}`);
    await fsp.writeFile(tmpFile, data, { mode: 0o644 });
    await fsp.rename(tmpFile, full);
    const stat = await fsp.stat(full);
    return { path: rel, mtime: Math.round(stat.mtimeMs), size: stat.size };
  }

  async rename(from, to) {
    const source = await this.target(from);
    const destination = await this.target(to);
    if (await lstatOrNull(destination)) throw fail("Destination already exists in the vault.", 409);
    await fsp.rename(source, destination);
  }

  // Obsidian trash: <vault>/.trash, never a permanent deletion.
  async trash(rel) {
    const source = await this.target(rel);
    if (!(await lstatOrNull(source))) return;
    const ext = path.posix.extname(rel);
    const base = path.posix.basename(rel, ext);
    let destination;
    for (let index = 1; ; index += 1) {
      const suffix = index > 1 ? ` ${index}` : "";
      destination = await this.target(`${TRASH_PREFIX}${base}${suffix}${ext}`, { allowTrash: true });
      if (!(await lstatOrNull(destination))) break;
    }
    await fsp.rename(source, destination);
  }
}

async function applyOp(vault, op, files, written) {
  if (op.type === "rename") return vault.rename(op.from, op.to);
  if (op.type === "trash") return vault.trash(op.path);
  if (op.type !== "write") return null;
  const data = op.fileId ? await files?.raw(op.fileId) : Buffer.from(op.text, "utf8");
  if (!data) return { path: op.path, error: "Attachment not found in Noyau." };
  written.push(await vault.write(op.path, data));
  return null;
}

// Applies the operations on a local vault; returns the written files (for commitState).
export async function applyOps(vault, ops, files) {
  const written = [];
  const errors = [];
  for (const op of ops) {
    try {
      const failure = await applyOp(vault, op, files, written);
      if (failure) errors.push(failure);
    } catch (error) {
      if (!error.statusCode && !error.code) throw error;
      errors.push({ path: op.path || op.to, error: error.statusCode ? error.message : `Write failed (${error.code}).` });
    }
  }
  return { written, errors };
}
