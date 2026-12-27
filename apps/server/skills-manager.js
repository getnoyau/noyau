// SPDX-License-Identifier: AGPL-3.0-only
// Skills manager: folders holding a SKILL.md, sorted by scope (global, engine, Claude account, project).
// Global skills live in one source (dataDir/skills) and are symlinked into the engine and account roots.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { clearSkillsCache } from "./skills-catalog.js";
import { openConfined, readConfined, writeConfined } from "./safe-file.js";
import { parseFrontmatter, setFrontmatter, splitFrontmatter } from "../../packages/shared/skill-frontmatter.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { reviewSkill, skillRightsQuestion } from "./skill-import-rights.js";
import { fold } from "./systems/skill-safety.js";

export { setFrontmatter, splitFrontmatter };

const run = promisify(execFile);
export const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SEGMENT = /^[^/\\\x00-\x1f]{1,128}$/;
const CATEGORY = /^[^\x00-\x1f\x7f/\\]{1,40}$/;
const MAX_TEXT_BYTES = 512 * 1024;
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 500;
const MAX_DEPTH = 8;

export class SkillError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function validName(name) {
  const text = String(name ?? "");
  if (!SKILL_NAME.test(text) || text.includes("..")) throw new SkillError("Invalid name. Use up to 64 letters, digits, periods, hyphens, or underscores.");
  return text;
}

// Relative path of an attached file: validated segments, never ".", ".." or absolute.
export function validRelative(relative) {
  const parts = String(relative ?? "").replace(/\\/g, "/").split("/").filter((part) => part !== "");
  if (!parts.length || parts.length > MAX_DEPTH || String(relative).startsWith("/")) throw new SkillError("Invalid file path.");
  for (const part of parts) if (!SEGMENT.test(part) || part === "." || part === "..") throw new SkillError("Invalid file path.");
  return parts.join("/");
}

const inside = (parent, child) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
const exists = (target) => fs.lstat(target).then(() => true, () => false);
const realOrNull = (target) => fs.realpath(target).catch(() => null);

export function skillTemplate({ name, description, body }) {
  return setFrontmatter(`${body ? String(body).trim() + "\n" : `# ${name}\n\nDescribe when to use this skill and the steps to follow.\n`}`, { name, description: description || "" });
}

async function moveDir(from, to) {
  try { await fs.rename(from, to); } catch (error) {
    if (error.code !== "EXDEV") throw error;
    await fs.cp(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    await fs.rm(from, { recursive: true, force: true });
  }
}

async function walk(dir, base = dir, depth = 0, out = []) {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return out;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= MAX_FILES) break;
    const full = path.join(dir, entry.name);
    const relative = path.relative(base, full).split(path.sep).join("/");
    if (entry.isSymbolicLink()) { out.push({ path: relative, link: true }); continue; }
    if (entry.isDirectory()) { out.push({ path: relative, dir: true }); await walk(full, base, depth + 1, out); continue; }
    if (entry.isFile()) { const stat = await fs.stat(full).catch(() => null); out.push({ path: relative, size: stat?.size || 0 }); }
  }
  return out;
}

async function removeLinks(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) await fs.unlink(full);
    else if (entry.isDirectory()) await removeLinks(full);
    else if (!entry.isFile()) await fs.rm(full, { force: true });
  }
}

// Every file of an extracted skill, with its bytes. Links are already gone.
async function readFiles(dir, relative = "") {
  const out = [];
  for (const entry of await fs.readdir(path.join(dir, relative), { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await readFiles(dir, rel));
    else out.push({ path: rel, data: await fs.readFile(path.join(dir, rel)) });
  }
  return out;
}

// Before anything is installed: nothing moves until every right asked for has an answer.
async function settleRights(items, rights) {
  const reviews = [];
  for (const item of items) reviews.push({ ...item, review: reviewSkill(item.name, await readFiles(item.dir)) });
  if (reviews.some(({ review }) => review.asks.length) && rights !== "remove" && rights !== "keep") {
    throw Object.assign(new SkillError("This skill asks for rights of its own. Choose whether to keep them.", 409), { details: skillRightsQuestion(reviews.map((item) => item.review)) });
  }
  const removed = [], leftOut = [];
  for (const { dir, name, review } of reviews) {
    for (const file of review.junk) await fs.rm(path.join(dir, file), { force: true });
    // The whole hidden file or folder, from its first hidden name down.
    for (const file of review.hidden) {
      const parts = file.split("/");
      await fs.rm(path.join(dir, ...parts.slice(0, parts.findIndex((part) => fold(part).startsWith(".")) + 1)), { recursive: true, force: true });
    }
    if (review.hidden.length) leftOut.push({ name, files: review.hidden });
    // What cannot be read can never be kept.
    if (!review.asks.length || (rights === "keep" && review.readable)) continue;
    for (const [file, data] of review.changes) await (data === null ? fs.rm(path.join(dir, file), { force: true }) : fs.writeFile(path.join(dir, file), data));
    removed.push(name);
  }
  return { removed, leftOut };
}

export class SkillsManager {
  // accounts() -> [{ id, name, dir }] ; projects() -> [{ id, name, root }] ; agents() -> [{ id, name, dir }] ; engines() -> { claude: true, ... }.
  constructor({ dataDir, home = os.homedir(), accounts = () => [], projects = () => [], agents = () => [], engines = null, unzip = "unzip", now = () => Date.now() }) {
    this.dataDir = path.resolve(dataDir);
    this.home = path.resolve(home);
    this.accounts = accounts;
    this.projects = projects;
    this.agents = agents;
    this.engines = engines;
    this.unzip = unzip;
    this.now = now;
    this.globalRoot = path.join(this.dataDir, "skills");
    this.trashRoot = path.join(this.dataDir, "skills-trash");
    this.metaFile = path.join(this.dataDir, "skills-meta.json");
    this.queue = Promise.resolve();
  }

  // One write operation at a time: renames and links stay consistent.
  serial(task) {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next.finally(() => clearSkillsCache());
  }

  engineRoots() {
    return {
      claude: { label: "Claude", roots: [path.join(this.home, ".claude", "skills")], home: path.join(this.home, ".claude") },
      codex: { label: "Codex", roots: [path.join(this.home, ".agents", "skills"), path.join(this.home, ".codex", "skills")], home: path.join(this.home, ".codex") },
      antigravity: { label: "Antigravity", roots: [path.join(this.home, ".gemini", "config", "skills")], home: path.join(this.home, ".gemini") },
    };
  }

  scopes() {
    const scopes = [{ id: "global", kind: "global", label: "Globaux", roots: [this.globalRoot] }];
    for (const [id, engine] of Object.entries(this.engineRoots())) scopes.push({ id: `engine:${id}`, kind: "engine", engine: id, label: engine.label, roots: engine.roots });
    for (const account of this.accounts() || []) if (account?.dir) scopes.push({ id: `account:${account.id}`, kind: "account", label: account.name || account.id, roots: [path.join(account.dir, "skills")] });
    for (const agent of this.agents() || []) if (agent?.dir) scopes.push({ id: `agent:${agent.id}`, kind: "agent", label: agent.name || agent.id, projectId: agent.projectId || null, projectName: agent.projectName || "", recent: agent.recent || 0, assistant: agent.assistant || "claude", roots: [agent.dir] });
    for (const project of this.projects() || []) if (project?.root) scopes.push({ id: `project:${project.id}`, kind: "project", label: project.name || project.id, anchor: project.root, roots: [path.join(project.root, ".claude", "skills"), path.join(project.root, ".agents", "skills")] });
    return scopes;
  }

  scope(id) {
    const scope = this.scopes().find((item) => item.id === id);
    if (!scope) throw new SkillError("Scope not found.", 404);
    return scope;
  }

  // Sync targets of global skills: the main root of each engine and of each Claude account.
  targets() {
    const engines = this.engineRoots();
    const list = Object.entries(engines).map(([id, engine]) => ({ id: `engine:${id}`, label: engine.label, root: engine.roots[0], home: engine.home }));
    for (const account of this.accounts() || []) if (account?.dir) list.push({ id: `account:${account.id}`, label: account.name || account.id, root: path.join(account.dir, "skills"), home: account.dir });
    return list;
  }

  rootOf(scopeId, rootIndex = 0) {
    const scope = this.scope(scopeId);
    const index = Number(rootIndex) || 0;
    if (!Number.isInteger(index) || index < 0 || index >= scope.roots.length) throw new SkillError("Folder not found.", 404);
    return { scope, root: scope.roots[index], index };
  }

  async realGlobal() { return (await realOrNull(this.globalRoot)) || this.globalRoot; }

  // A skill's folder, checked: it stays inside its root (a link to the global source is accepted for reading).
  async locate(scopeId, rootIndex, name, { write = false } = {}) {
    const { scope, root, index } = this.rootOf(scopeId, rootIndex);
    validName(name);
    if (scope.anchor) await this.assertRoot(root, { read: true });
    const dir = path.join(root, name);
    const stat = await fs.lstat(dir).catch(() => null);
    if (!stat) throw new SkillError("Skill not found.", 404);
    const realRoot = (await realOrNull(root)) || root;
    const real = await realOrNull(dir);
    if (!real) throw new SkillError("Skill not found.", 404);
    const linkedGlobal = stat.isSymbolicLink() && inside(await this.realGlobal(), real) && scope.kind !== "global";
    if (!inside(realRoot, real) && !linkedGlobal) throw new SkillError("This skill points outside the allowed folders: read only.", 403);
    if (write && (linkedGlobal || stat.isSymbolicLink())) throw new SkillError(linkedGlobal ? "Global skill: edit it from Global." : "Symbolic link: read only.", 409);
    // A project's tree belongs to its members: open files confined to the project root, which they cannot relink.
    const confine = linkedGlobal ? [this.globalRoot] : scope.anchor ? [scope.anchor] : [real];
    return { scope, root, index, dir, real, linkedGlobal, symlink: stat.isSymbolicLink(), confine };
  }

  async readMeta() {
    try { const meta = (await readJsonFile(this.metaFile, null)) || {}; return { categories: meta.categories || {}, folders: Array.isArray(meta.folders) ? meta.folders : [], authors: meta.authors || {} }; }
    catch { return { categories: {}, folders: [], authors: {} }; }
  }

  async writeMeta(meta) {
    await writeJsonAtomic(this.metaFile, meta, { newline: false });
  }

  key(scopeId, index, name) { return `${scopeId}|${index}|${name}`; }

  async moveMeta(fromKey, toKey) {
    const meta = await this.readMeta();
    let changed = false;
    if (fromKey in meta.categories) {
      if (toKey) meta.categories[toKey] = meta.categories[fromKey];
      delete meta.categories[fromKey];
      changed = true;
    }
    if (fromKey in meta.authors) {
      if (toKey) meta.authors[toKey] = meta.authors[fromKey];
      delete meta.authors[fromKey];
      changed = true;
    }
    if (changed) await this.writeMeta(meta);
  }

  async targetState(target, name, globalReal) {
    const link = path.join(target.root, name);
    const stat = await fs.lstat(link).catch(() => null);
    if (!stat) return (await exists(target.root)) || (await exists(target.home)) ? "absent" : "unavailable";
    if (stat.isSymbolicLink() && (await realOrNull(link)) === globalReal) return "installed";
    return "conflict";
  }

  async summary(scope, index, root, name, meta, globalReal, targets) {
    const dir = path.join(root, name);
    const stat = await fs.lstat(dir).catch(() => null);
    if (!stat || !(stat.isDirectory() || stat.isSymbolicLink())) return null;
    const skillFile = path.join(dir, "SKILL.md");
    const fileStat = await fs.stat(skillFile).catch(() => null);
    if (!fileStat?.isFile()) return null;
    const real = await realOrNull(dir);
    const linkedGlobal = stat.isSymbolicLink() && Boolean(real) && inside(globalReal, real) && scope.kind !== "global";
    let head = "";
    const handle = await fs.open(skillFile, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK).catch(() => null);
    if (handle) {
      try { const buffer = Buffer.alloc(4096); const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0); head = buffer.subarray(0, bytesRead).toString("utf8"); }
      finally { await handle.close(); }
    }
    const fields = parseFrontmatter(head);
    const key = this.key(scope.id, index, name);
    const author = meta.authors[key];
    const item = {
      name, root: index, title: String(fields.name || name).slice(0, 80), description: String(fields.description || "").slice(0, 400),
      category: meta.categories[key] || "", modified: Math.round(fileStat.mtimeMs), size: fileStat.size,
      addedBy: author?.addedBy || "", addedByName: author?.addedByName || "",
      addedAt: author?.addedAt || Math.round(fileStat.birthtimeMs || fileStat.mtimeMs),
      linked: linkedGlobal ? "global" : stat.isSymbolicLink() ? "external" : null, readOnly: stat.isSymbolicLink(),
    };
    if (scope.kind === "global") {
      item.targets = {};
      for (const target of targets) item.targets[target.id] = await this.targetState(target, name, real);
    }
    return item;
  }

  async list() {
    const meta = await this.readMeta();
    const globalReal = await this.realGlobal();
    const targets = this.targets();
    const scopes = [];
    for (const scope of this.scopes()) {
      const roots = [];
      const skills = [];
      for (const [index, root] of scope.roots.entries()) {
        const relinked = scope.anchor && await this.assertRoot(root, { read: true }).then(() => false, () => true);
        const entries = relinked ? null : await fs.readdir(root, { withFileTypes: true }).catch(() => null);
        roots.push({ index, path: root, exists: Boolean(entries) });
        for (const entry of (entries || []).sort((a, b) => a.name.localeCompare(b.name))) {
          if (!SKILL_NAME.test(entry.name) || skills.length >= 500) continue;
          const item = await this.summary(scope, index, root, entry.name, meta, globalReal, targets);
          if (item) skills.push(item);
        }
      }
      scopes.push({ id: scope.id, kind: scope.kind, engine: scope.engine, label: scope.label, roots, skills });
    }
    return { scopes, targets: targets.map(({ id, label, root }) => ({ id, label, root })), folders: meta.folders, globalRoot: this.globalRoot };
  }

  async read(scopeId, rootIndex, name) {
    const found = await this.locate(scopeId, rootIndex, name);
    const content = (await readConfined(path.join(found.real, "SKILL.md"), found.confine))?.toString("utf8") ?? "";
    const meta = await this.readMeta();
    const key = this.key(scopeId, found.index, name);
    const author = meta.authors[key];
    const files = (await walk(found.real)).filter((file) => file.path !== "SKILL.md");
    return {
      scope: scopeId, root: found.index, name, content, files,
      category: meta.categories[key] || "",
      addedBy: author?.addedBy || "", addedByName: author?.addedByName || "", addedAt: author?.addedAt || null,
      linked: found.linkedGlobal ? "global" : found.symlink ? "external" : null, readOnly: found.symlink, path: found.dir,
    };
  }

  async create(scopeId, rootIndex, { name, description = "", body = "", content = null, category = "", author = null }) {
    return this.serial(async () => {
      validName(name);
      const { root, index } = this.rootOf(scopeId, rootIndex);
      const dir = path.join(root, name);
      if (await exists(dir)) throw new SkillError("A skill with this name already exists here.", 409);
      await fs.mkdir(root, { recursive: true });
      await this.assertRoot(root);
      const text = content === null ? skillTemplate({ name, description, body }) : String(content);
      if (Buffer.byteLength(text) > MAX_TEXT_BYTES) throw new SkillError("SKILL.md too large.");
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, "SKILL.md"), text);
      if (category) await this.setCategoryNow(scopeId, index, name, category);
      await this.setAuthorNow(scopeId, index, name, author);
      return { scope: scopeId, root: index, name };
    });
  }

  // The root itself must not be a link to elsewhere (e.g. ~/.claude/skills -> /etc).
  // In a project every folder from the project root down (.claude, skills) is checked: a member can relink any of them.
  async assertRoot(root, { read = false } = {}) {
    const anchor = this.scopes().find((scope) => scope.anchor && scope.roots.includes(root))?.anchor;
    const parts = anchor ? path.relative(anchor, root).split(path.sep) : [];
    const chain = anchor ? parts.map((_, index) => path.join(anchor, ...parts.slice(0, index + 1))) : [root];
    for (const current of chain) {
      const stat = await fs.lstat(current).catch(() => null);
      if (!stat) break;
      if (stat.isSymbolicLink()) throw new SkillError(`This skill folder is a symbolic link: ${read ? "access denied" : "write denied"}.`, 403);
    }
    if (anchor) {
      const [realAnchor, realRoot] = await Promise.all([realOrNull(anchor), realOrNull(root)]);
      if (realAnchor && realRoot && !inside(realAnchor, realRoot)) throw new SkillError("Ce dossier de skills pointe hors du projet.", 403);
    }
  }

  async writeSkillFile(scopeId, rootIndex, name, content) {
    return this.writeFile(scopeId, rootIndex, name, "SKILL.md", { content });
  }

  async resolveFile(found, relative, { create = false } = {}) {
    const clean = validRelative(relative);
    const target = path.join(found.real, ...clean.split("/"));
    const parent = path.dirname(target);
    const parts = clean.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const stat = await fs.lstat(path.join(found.real, ...parts.slice(0, index))).catch(() => null);
      if (!stat) break;
      if (stat.isSymbolicLink()) throw new SkillError("Path outside the skill.", 403);
    }
    if (create) await fs.mkdir(parent, { recursive: true });
    const parentReal = await realOrNull(parent);
    if (!parentReal || !inside(found.real, parentReal)) throw new SkillError("Path outside the skill.", 403);
    const stat = await fs.lstat(target).catch(() => null);
    if (stat?.isSymbolicLink()) throw new SkillError("Symbolic link: access denied.", 403);
    return { target, clean, stat };
  }

  async readFile(scopeId, rootIndex, name, relative) {
    const found = await this.locate(scopeId, rootIndex, name);
    const { target, clean, stat } = await this.resolveFile(found, relative);
    if (!stat?.isFile()) throw new SkillError("File not found.", 404);
    if (stat.size > MAX_TEXT_BYTES) return { path: clean, size: stat.size, binary: true };
    const opened = await openConfined(target, found.confine);
    if (!opened) throw new SkillError("Path outside the skill.", 403);
    const buffer = await opened.handle.readFile().finally(() => opened.handle.close().catch(() => {}));
    if (buffer.includes(0)) return { path: clean, size: stat.size, binary: true };
    return { path: clean, size: stat.size, content: buffer.toString("utf8") };
  }

  async writeFile(scopeId, rootIndex, name, relative, { content = null, base64 = null }) {
    return this.serial(async () => {
      const found = await this.locate(scopeId, rootIndex, name, { write: true });
      const data = base64 !== null ? Buffer.from(String(base64), "base64") : Buffer.from(String(content ?? ""), "utf8");
      if (data.length > (base64 !== null ? MAX_IMPORT_BYTES : MAX_TEXT_BYTES)) throw new SkillError("File too large.");
      const { target, clean, stat } = await this.resolveFile(found, relative, { create: true });
      if (stat && !stat.isFile()) throw new SkillError("A folder has this name.", 409);
      if (!(await writeConfined(target, found.confine, data))) throw new SkillError("Path outside the skill.", 403);
      return { path: clean, size: data.length };
    });
  }

  async deleteFile(scopeId, rootIndex, name, relative) {
    return this.serial(async () => {
      const found = await this.locate(scopeId, rootIndex, name, { write: true });
      const { target, clean, stat } = await this.resolveFile(found, relative);
      if (clean === "SKILL.md") throw new SkillError("SKILL.md is required.");
      if (!stat) throw new SkillError("File not found.", 404);
      await fs.rm(target, { recursive: stat.isDirectory(), force: true });
      return { ok: true };
    });
  }

  async setCategoryNow(scopeId, index, name, category) {
    const meta = await this.readMeta();
    const key = this.key(scopeId, index, name);
    const text = String(category ?? "").trim();
    if (text && !CATEGORY.test(text)) throw new SkillError("Invalid folder name.");
    if (text) { meta.categories[key] = text; if (!meta.folders.includes(text)) meta.folders.push(text); }
    else delete meta.categories[key];
    await this.writeMeta(meta);
  }

  async setAuthorNow(scopeId, index, name, author) {
    if (!author?.addedBy && !author?.addedByName) return;
    const meta = await this.readMeta();
    const key = this.key(scopeId, index, name);
    const existing = meta.authors[key];
    meta.authors[key] = {
      addedBy: String(author.addedBy || existing?.addedBy || ""),
      addedByName: String(author.addedByName || existing?.addedByName || author.addedBy || ""),
      addedAt: existing?.addedAt || author.addedAt || this.now(),
    };
    await this.writeMeta(meta);
  }

  async setCategory(scopeId, rootIndex, name, category) {
    return this.serial(async () => {
      const found = await this.locate(scopeId, rootIndex, name);
      await this.setCategoryNow(scopeId, found.index, name, category);
      return { ok: true };
    });
  }

  async folders(action, name, newName) {
    return this.serial(async () => {
      const meta = await this.readMeta();
      const text = String(name ?? "").trim();
      if (!CATEGORY.test(text)) throw new SkillError("Invalid folder name.");
      if (action === "add") { if (!meta.folders.includes(text)) meta.folders.push(text); }
      else if (action === "rename") {
        const next = String(newName ?? "").trim();
        if (!CATEGORY.test(next)) throw new SkillError("Invalid folder name.");
        meta.folders = [...new Set(meta.folders.map((folder) => (folder === text ? next : folder)))];
        for (const key of Object.keys(meta.categories)) if (meta.categories[key] === text) meta.categories[key] = next;
      } else if (action === "remove") {
        meta.folders = meta.folders.filter((folder) => folder !== text);
        for (const key of Object.keys(meta.categories)) if (meta.categories[key] === text) delete meta.categories[key];
      } else throw new SkillError("Unknown action.");
      await this.writeMeta(meta);
      return { folders: meta.folders };
    });
  }

  // Links of a global skill from the targets that point to it.
  async installedTargets(name) {
    const real = await realOrNull(path.join(this.globalRoot, name));
    const result = [];
    for (const target of this.targets()) if (real && (await this.targetState(target, name, real)) === "installed") result.push(target);
    return result;
  }

  async setTarget(name, targetId, enabled) {
    return this.serial(async () => {
      validName(name);
      const source = path.join(this.globalRoot, name);
      const real = await realOrNull(source);
      if (!real) throw new SkillError("Global skill not found.", 404);
      const targets = targetId === "all" ? this.targets() : this.targets().filter((target) => target.id === targetId);
      if (!targets.length) throw new SkillError("Target not found.", 404);
      const states = {};
      for (const target of targets) {
        const state = await this.targetState(target, name, real);
        const link = path.join(target.root, name);
        if (enabled && state === "absent") {
          await fs.mkdir(target.root, { recursive: true });
          await this.assertRoot(target.root);
          await fs.symlink(source, link, "dir");
          states[target.id] = "installed";
        } else if (!enabled && state === "installed") {
          await fs.unlink(link);
          states[target.id] = "absent";
        } else states[target.id] = state;
      }
      return { targets: states };
    });
  }

  async rename(scopeId, rootIndex, name, newName) {
    return this.serial(async () => {
      validName(newName);
      const found = await this.locate(scopeId, rootIndex, name);
      if (found.symlink && !found.linkedGlobal) throw new SkillError("Symbolic link: read only.", 409);
      if (found.linkedGlobal) throw new SkillError("Global skill: rename it from Global.", 409);
      if (newName === name) return { scope: scopeId, root: found.index, name };
      const destination = path.join(found.root, newName);
      if (await exists(destination)) throw new SkillError("A skill with this name already exists here.", 409);
      const linked = found.scope.kind === "global" ? await this.installedTargets(name) : [];
      for (const target of linked) await fs.unlink(path.join(target.root, name));
      await fs.rename(found.dir, destination);
      for (const target of linked) {
        const link = path.join(target.root, newName);
        if (!(await exists(link))) await fs.symlink(destination, link, "dir");
      }
      await this.renameInFrontmatter(destination, name, newName);
      await this.moveMeta(this.key(scopeId, found.index, name), this.key(scopeId, found.index, newName));
      return { scope: scopeId, root: found.index, name: newName };
    });
  }

  async renameInFrontmatter(dir, oldName, newName) {
    const file = path.join(dir, "SKILL.md");
    const text = await fs.readFile(file, "utf8").catch(() => null);
    if (text === null) return;
    const fields = parseFrontmatter(text);
    if (!fields.name || fields.name === oldName) await fs.writeFile(file, setFrontmatter(text, { name: newName }));
  }

  async copyInto(found, scopeId, rootIndex, newName, { move }) {
    validName(newName);
    const { root, index } = this.rootOf(scopeId, rootIndex);
    const destination = path.join(root, newName);
    if (await exists(destination)) throw new SkillError("A skill with this name already exists at the destination.", 409);
    await fs.mkdir(root, { recursive: true });
    await this.assertRoot(root);
    if (move) {
      const linked = found.scope.kind === "global" ? await this.installedTargets(found.dir.split(path.sep).pop()) : [];
      for (const target of linked) await fs.unlink(path.join(target.root, path.basename(found.dir)));
      await moveDir(found.dir, destination);
    } else {
      await fs.cp(found.real, destination, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
      await removeLinks(destination);
    }
    if (newName !== path.basename(found.dir)) await this.renameInFrontmatter(destination, path.basename(found.dir), newName);
    return { scope: scopeId, root: index, name: newName };
  }

  async duplicate(scopeId, rootIndex, name, { toScope = scopeId, toRoot = 0, newName, author = null } = {}) {
    return this.serial(async () => {
      const found = await this.locate(scopeId, rootIndex, name);
      let target = newName;
      if (!target) {
        const { root } = this.rootOf(toScope, toRoot);
        target = toScope === scopeId && Number(toRoot) === found.index ? `${name}-copie` : name;
        for (let n = 2; await exists(path.join(root, target)); n += 1) target = `${name}-copie-${n}`;
      }
      const result = await this.copyInto(found, toScope, toRoot, target, { move: false });
      const meta = await this.readMeta();
      const fromKey = this.key(scopeId, found.index, name);
      const category = meta.categories[fromKey];
      if (category) await this.setCategoryNow(result.scope, result.root, result.name, category);
      await this.setAuthorNow(result.scope, result.root, result.name, author || meta.authors[fromKey]);
      return result;
    });
  }

  async move(scopeId, rootIndex, name, { toScope, toRoot = 0, newName = name }) {
    return this.serial(async () => {
      const found = await this.locate(scopeId, rootIndex, name);
      if (found.symlink) throw new SkillError("Symbolic link: move the source.", 409);
      if (toScope === scopeId && Number(toRoot) === found.index) throw new SkillError("The skill is already here.");
      const result = await this.copyInto(found, toScope, toRoot, newName, { move: true });
      await this.moveMeta(this.key(scopeId, found.index, name), this.key(result.scope, result.root, result.name));
      return result;
    });
  }

  async remove(scopeId, rootIndex, name) {
    return this.serial(async () => {
      const found = await this.locate(scopeId, rootIndex, name);
      // A link (to the global source or elsewhere) is only removed: the source stays intact.
      if (found.symlink) { await fs.unlink(found.dir); return { unlinked: true }; }
      const linked = found.scope.kind === "global" ? await this.installedTargets(name) : [];
      for (const target of linked) await fs.unlink(path.join(target.root, name));
      const id = `${this.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
      const entry = path.join(this.trashRoot, id);
      await fs.mkdir(entry, { recursive: true });
      const meta = await this.readMeta();
      const key = this.key(scopeId, found.index, name);
      await fs.writeFile(path.join(entry, "meta.json"), JSON.stringify({ id, name, scope: scopeId, scopeLabel: found.scope.label, root: found.index, deletedAt: this.now(), category: meta.categories[key] || "", author: meta.authors[key] || null, targets: linked.map((target) => target.id) }));
      await moveDir(found.dir, path.join(entry, "skill"));
      await this.moveMeta(key, null);
      return { trashed: id };
    });
  }

  async trash() {
    const entries = await fs.readdir(this.trashRoot, { withFileTypes: true }).catch(() => []);
    const items = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const meta = await fs.readFile(path.join(this.trashRoot, entry.name, "meta.json"), "utf8").then(JSON.parse).catch(() => null);
      if (meta && meta.id === entry.name) items.push(meta);
    }
    return items.sort((a, b) => b.deletedAt - a.deletedAt);
  }

  trashEntry(id) {
    if (!/^[a-z0-9]+-[a-f0-9]{8}$/.test(String(id))) throw new SkillError("Item not found.", 404);
    return path.join(this.trashRoot, id);
  }

  async restore(id) {
    return this.serial(async () => {
      const entry = this.trashEntry(id);
      const meta = await fs.readFile(path.join(entry, "meta.json"), "utf8").then(JSON.parse).catch(() => null);
      if (!meta) throw new SkillError("Item not found.", 404);
      let scope;
      try { scope = this.rootOf(meta.scope, meta.root); } catch { throw new SkillError("The original scope no longer exists.", 409); }
      const destination = path.join(scope.root, validName(meta.name));
      if (await exists(destination)) throw new SkillError("A skill with this name already exists at its original location.", 409);
      await fs.mkdir(scope.root, { recursive: true });
      await this.assertRoot(scope.root);
      await moveDir(path.join(entry, "skill"), destination);
      await fs.rm(entry, { recursive: true, force: true });
      if (meta.category) await this.setCategoryNow(meta.scope, scope.index, meta.name, meta.category);
      if (meta.author) await this.setAuthorNow(meta.scope, scope.index, meta.name, meta.author);
      for (const target of this.targets().filter((item) => (meta.targets || []).includes(item.id))) {
        const link = path.join(target.root, meta.name);
        if (!(await exists(link))) await fs.symlink(destination, link, "dir").catch(() => {});
      }
      return { scope: meta.scope, root: scope.index, name: meta.name };
    });
  }

  async purge(id) {
    return this.serial(async () => {
      if (id === "all") { await fs.rm(this.trashRoot, { recursive: true, force: true }); return { ok: true }; }
      await fs.rm(this.trashEntry(id), { recursive: true, force: true });
      return { ok: true };
    });
  }

  async tempDir() {
    const base = path.join(this.dataDir, "tmp");
    await fs.mkdir(base, { recursive: true });
    return fs.mkdtemp(path.join(base, "skill-import-"));
  }

  // Skills found in an extracted folder: SKILL.md at the root, or one subfolder per skill.
  async discover(dir, fallbackName) {
    await removeLinks(dir);
    if (await exists(path.join(dir, "SKILL.md"))) return [{ dir, name: fallbackName }];
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const found = [];
    for (const entry of entries) {
      if (entry.isDirectory() && await exists(path.join(dir, entry.name, "SKILL.md"))) found.push({ dir: path.join(dir, entry.name), name: entry.name });
    }
    if (!found.length && entries.length === 1 && entries[0].isDirectory()) return this.discover(path.join(dir, entries[0].name), entries[0].name);
    return found;
  }

  // rights: "remove" or "keep" once a person answered, "trusted" for the signed catalogue, anything else asks.
  async installFound(found, scopeId, rootIndex, category, author = null, rights = null) {
    const { root, index } = this.rootOf(scopeId, rootIndex);
    if (!found.length) throw new SkillError("No SKILL.md found in the import.");
    await fs.mkdir(root, { recursive: true });
    await this.assertRoot(root);
    const imported = [];
    for (const item of found) {
      const fields = parseFrontmatter(await fs.readFile(path.join(item.dir, "SKILL.md"), "utf8").catch(() => ""));
      const name = SKILL_NAME.test(item.name || "") && !item.name.includes("..") ? item.name : SKILL_NAME.test(fields.name || "") ? fields.name : null;
      if (!name) throw new SkillError(`Invalid skill name: “${String(item.name || "").slice(0, 64)}”.`);
      if (await exists(path.join(root, name))) throw new SkillError(`“${name}” already exists here.`, 409);
      imported.push({ dir: item.dir, name });
    }
    const settled = rights === "trusted" ? { removed: [], leftOut: [] } : await settleRights(imported, rights);
    for (const item of imported) {
      await moveDir(item.dir, path.join(root, item.name));
      if (category) await this.setCategoryNow(scopeId, index, item.name, category);
      await this.setAuthorNow(scopeId, index, item.name, author);
    }
    return { scope: scopeId, root: index, names: imported.map((item) => item.name), ...settled };
  }

  async importZip(scopeId, rootIndex, buffer, { name = "", category = "", author = null, rights = null } = {}) {
    return this.serial(async () => {
      if (!Buffer.isBuffer(buffer) || !buffer.length) throw new SkillError("Empty archive.");
      if (buffer.length > MAX_IMPORT_BYTES) throw new SkillError("Archive too large (20 MB max).");
      this.rootOf(scopeId, rootIndex);
      const work = await this.tempDir();
      try {
        const archive = path.join(work, "import.zip");
        const out = path.join(work, "out");
        await fs.writeFile(archive, buffer);
        let listing;
        try { listing = (await run(this.unzip, ["-Z1", archive], { maxBuffer: 4 * 1024 * 1024 })).stdout; }
        catch { throw new SkillError("Unreadable zip archive."); }
        const entries = listing.split("\n").filter(Boolean);
        if (entries.length > MAX_FILES) throw new SkillError("Archive too large (500 files max).");
        for (const entry of entries) if (!entry.startsWith("__MACOSX/")) validRelative(entry);
        let sizes = 0;
        const symlinks = [];
        try {
          const verbose = (await run(this.unzip, ["-Zl", archive], { maxBuffer: 4 * 1024 * 1024 })).stdout;
          for (const line of verbose.split("\n")) {
            const size = /^\S+\s+\S+\s+\S+\s+(\d+)\s/.exec(line);
            if (size) sizes += Number(size[1]);
            // Skip symlinks before extraction: Apple's unzip aborts with "symlink error: Permission denied" on external targets.
            const sym = /^l\S+\s+\S+\s+\S+\s+\d+\s+\S+\s+\d+\s+\S+\s+\S+\s+\S+\s+(.+)$/.exec(line);
            if (sym) symlinks.push(sym[1]);
          }
        } catch {}
        if (sizes > 4 * MAX_IMPORT_BYTES) throw new SkillError("Archive too large once extracted.");
        await fs.mkdir(out);
        // Only pass -x when symlinks actually exist: upstream unzip (macOS) fails if -x matches nothing.
        const extractArgs = ["-q", "-n", archive, "-d", out, ...(symlinks.length ? ["-x", ...symlinks] : [])];
        try { await run(this.unzip, extractArgs, { maxBuffer: 1024 * 1024 }); }
        catch (error) {
          const reason = String(error?.stderr || error?.message || "").trim().split("\n").pop().slice(0, 200);
          console.warn(`skills: unzip failed (${error?.code ?? "?"}): ${reason}`);
          throw new SkillError("Extraction failed.");
        }
        await fs.rm(path.join(out, "__MACOSX"), { recursive: true, force: true });
        const fallback = String(name || "").replace(/\.zip$/i, "") || "skill";
        return await this.installFound(await this.discover(out, fallback), scopeId, rootIndex, category, author, rights);
      } finally { await fs.rm(work, { recursive: true, force: true }); }
    });
  }

  // Import of a folder picked in the browser: [{ path: "my-skill/SKILL.md", base64 }].
  async importFiles(scopeId, rootIndex, files, { category = "", author = null, rights = null } = {}) {
    return this.serial(async () => {
      if (!Array.isArray(files) || !files.length) throw new SkillError("Empty folder.");
      if (files.length > MAX_FILES) throw new SkillError("Folder too large (500 files max).");
      this.rootOf(scopeId, rootIndex);
      const work = await this.tempDir();
      try {
        const out = path.join(work, "out");
        await fs.mkdir(out);
        let total = 0;
        for (const file of files) {
          const relative = validRelative(file?.path);
          const data = Buffer.from(String(file?.base64 ?? ""), "base64");
          total += data.length;
          if (total > MAX_IMPORT_BYTES) throw new SkillError("Folder too large (20 MB max).");
          const target = path.join(out, ...relative.split("/"));
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, data, { flag: "wx" }).catch((error) => { if (error.code === "EEXIST") throw new SkillError("Duplicate file in the import."); throw error; });
        }
        return await this.installFound(await this.discover(out, "skill"), scopeId, rootIndex, category, author, rights);
      } finally { await fs.rm(work, { recursive: true, force: true }); }
    });
  }
}
