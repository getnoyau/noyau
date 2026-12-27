// SPDX-License-Identifier: AGPL-3.0-only
// Certified skills: browse the signed catalogue, turn a skill on for a project (every engine) or one agent,
// see when a newer certified version exists, and turn it off (to the skills trash, restorable).
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MARKER_FILE, PROJECT_KINDS, SOURCE_FILE, sha256, sourceNote, verifyIndex } from "./skills-certification.js";
import { SkillError } from "./skills-manager.js";

export const BUNDLED_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../catalog/skills");
export const REMOTE_URL = "https://getnoyau.com/skills-catalog";
export const CERTIFIED_CATEGORY = "Certified";
const INDEX_CACHE_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 15_000;

const inside = (root, target) => target === root || target.startsWith(`${root}${path.sep}`);

/** Public view of an entry: what the catalogue shows, without the file list. */
export function entryView(entry) {
  const { files, ...rest } = entry;
  return { ...rest, fileCount: files.length, bytes: files.reduce((total, file) => total + file.bytes, 0), version: entry.contentHash.slice(0, 12) };
}

export class CertifiedSkills {
  // manager = SkillsManager; remoteUrl = where getnoyau.com serves index.json and index.json.sig (null: bundled copy only).
  constructor({ manager, bundledDir = BUNDLED_DIR, remoteUrl = REMOTE_URL, fetch = globalThis.fetch, publicKey, now = () => Date.now(), log = () => {} }) {
    Object.assign(this, { manager, bundledDir, remoteUrl, fetch, now, log });
    this.verifyOptions = publicKey ? { publicKey } : {};
    this.cached = null;
  }

  async bundled() {
    const [bytes, signature] = await Promise.all([fs.readFile(path.join(this.bundledDir, "index.json")), fs.readFile(path.join(this.bundledDir, "index.json.sig"), "utf8")]);
    return { ...await verifyIndex(bytes, signature, this.verifyOptions), origin: "bundled" };
  }

  async download(url, as = "buffer") {
    const response = await this.fetch(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { "User-Agent": "noyau" } });
    if (!response.ok) throw new SkillError(`The catalogue source answered ${response.status}.`, 502);
    const data = Buffer.from(await response.arrayBuffer());
    return as === "text" ? data.toString("utf8") : data;
  }

  async remote() {
    if (!this.remoteUrl) return null;
    const [bytes, signature] = await Promise.all([this.download(`${this.remoteUrl}/index.json`), this.download(`${this.remoteUrl}/index.json.sig`, "text")]);
    return { ...await verifyIndex(bytes, signature, this.verifyOptions), origin: "remote" };
  }

  /** The newest verified index: the one getnoyau.com serves when it answers, else the copy shipped with Noyau. */
  async catalogue({ fresh = false } = {}) {
    if (!fresh && this.cached && this.now() - this.cached.at < INDEX_CACHE_MS) return this.cached.index;
    const [bundled, remote] = await Promise.all([
      this.bundled().catch((error) => { this.log(`Certified skills: bundled index refused: ${error.message}`); return null; }),
      this.remote().catch((error) => { this.log(`Certified skills: remote index unavailable: ${error.message}`); return null; }),
    ]);
    const index = [bundled, remote].filter(Boolean).sort((a, b) => (a.generatedAt < b.generatedAt ? 1 : -1))[0];
    if (!index) throw new SkillError("The certified skills catalogue cannot be verified right now.", 503);
    this.cached = { at: this.now(), index };
    return index;
  }

  async entry(id) {
    const index = await this.catalogue();
    if (!Object.hasOwn(index.skills, id)) throw new SkillError("This skill is not in the certified catalogue.", 404);
    return index.skills[id];
  }

  // A file's bytes, checked against the hash the signed index pins.
  async fileData(entry, file) {
    let data;
    if (entry.source.repo === "local") {
      const target = path.resolve(this.bundledDir, file.from);
      if (!inside(this.bundledDir, target)) throw new SkillError("Catalogue file outside its folder.", 422);
      data = await fs.readFile(target).catch(() => null);
      if (!data && this.remoteUrl) data = await this.download(`${this.remoteUrl}/${file.from.split("/").map(encodeURIComponent).join("/")}`);
    } else {
      data = await this.download(`https://raw.githubusercontent.com/${entry.source.repo}/${entry.source.commit}/${file.from.split("/").map(encodeURIComponent).join("/")}`);
    }
    if (!data || data.length !== file.bytes || sha256(data) !== file.sha256) throw new SkillError(`${entry.id}: ${file.path} does not match the certified version, nothing was installed.`, 422);
    return data;
  }

  /** One file of a certified skill, checked against the signed index. */
  async fileOf(id, name) {
    const entry = await this.entry(id);
    const file = entry.files.find((item) => item.path === name);
    if (!file) throw new SkillError(`${id}: no file ${name} in the certified version.`, 404);
    return this.fileData(entry, file);
  }

  // Global skills have one root (the manager syncs it to every engine); projects get the skill in .claude/skills (Claude) and .agents/skills (Codex, Antigravity); an agent in its own folder.
  rootsFor(scopeId) {
    const scope = this.manager.scope(scopeId);
    if (scope.kind !== "project" && scope.kind !== "agent" && scope.kind !== "global") throw new SkillError("Certified skills are turned on for global skills, a project or an agent.", 400);
    return scope.roots.map((root, index) => ({ root, index }));
  }

  async marker(root, name) {
    try { return JSON.parse(await fs.readFile(path.join(root, name, MARKER_FILE), "utf8")); }
    catch { return null; }
  }

  /** Certified skills present in a scope: { id: { version, update, roots } }. */
  async installed(scopeId) {
    const index = await this.catalogue();
    const found = {};
    for (const { root, index: rootIndex } of this.rootsFor(scopeId)) {
      for (const id of Object.keys(index.skills)) {
        const marker = await this.marker(root, id);
        if (marker?.id !== id) continue;
        const item = found[id] ||= { version: String(marker.contentHash || "").slice(0, 12), update: false, roots: [] };
        item.roots.push(rootIndex);
        if (marker.contentHash !== index.skills[id].contentHash) item.update = true;
      }
    }
    return found;
  }

  /** Turns a certified skill on (or updates it) in every root of the scope. */
  async enable(scopeId, id, { author = null } = {}) {
    const entry = await this.entry(id);
    const roots = this.rootsFor(scopeId);
    // Every root is checked before anything is written: a same-named skill of the user is never replaced.
    for (const { root } of roots) {
      const present = await fs.lstat(path.join(root, id)).catch(() => null);
      if (present && (await this.marker(root, id))?.id !== id) throw new SkillError(`A skill named “${id}” already exists here and is not the certified one.`, 409);
    }
    const contents = [];
    for (const file of entry.files) contents.push({ path: `${id}/${file.path}`, base64: (await this.fileData(entry, file)).toString("base64") });
    const marker = { id, contentHash: entry.contentHash, commit: entry.source.commit, repo: entry.source.repo, license: entry.license, installedAt: new Date(this.now()).toISOString() };
    contents.push({ path: `${id}/${SOURCE_FILE}`, base64: Buffer.from(sourceNote(entry)).toString("base64") });
    contents.push({ path: `${id}/${MARKER_FILE}`, base64: Buffer.from(`${JSON.stringify(marker, null, 2)}\n`).toString("base64") });
    for (const { root, index } of roots) {
      if (await this.marker(root, id)) await this.manager.remove(scopeId, index, id);
      await this.manager.importFiles(scopeId, index, contents, { category: CERTIFIED_CATEGORY, author, rights: "trusted" });
    }
    return { id, version: entry.contentHash.slice(0, 12), roots: roots.map((item) => item.index) };
  }

  /** Turns it off: each copy goes to the skills trash, from where it can be restored. */
  async disable(scopeId, id) {
    const roots = [];
    for (const { root, index } of this.rootsFor(scopeId)) {
      if ((await this.marker(root, id))?.id !== id) continue;
      await this.manager.remove(scopeId, index, id);
      roots.push(index);
    }
    if (!roots.length) throw new SkillError("This certified skill is not turned on here.", 404);
    return { id, roots };
  }

  /** Several at once (a starter pack): every skill is tried, failures are reported one by one. */
  async enableMany(scopeId, ids, { author = null } = {}) {
    const results = [];
    for (const id of [...new Set(ids.map(String))]) {
      try { results.push({ id, ok: true, ...await this.enable(scopeId, id, { author }) }); }
      catch (error) { results.push({ id, ok: false, error: error.message }); }
    }
    return results;
  }

  async listing() {
    const index = await this.catalogue();
    return {
      generatedAt: index.generatedAt, origin: index.origin, kinds: PROJECT_KINDS, packs: index.packs,
      skills: Object.values(index.skills).map(entryView).sort((a, b) => a.title.localeCompare(b.title)),
    };
  }
}
