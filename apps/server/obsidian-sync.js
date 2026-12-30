// SPDX-License-Identifier: AGPL-3.0-only
// Two-way sync between an Obsidian vault and a Noyau notebook. One engine (planVaultSync) serves two modes:
// vault on the server (local folder, admin only, applied here) and vault on the person's computer
// (File System Access API: the browser sends the requested files and applies the operations).
// Rules: nothing is overwritten when a note changed on both sides ("conflit Noyau" copy in the vault),
// deletions go to the trash (Noyau) or to .trash (vault), writes are atomic.
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalVault, MAX_VAULT_FILES, applyOps, inside } from "./obsidian-local-vault.js";
import { httpError as fail } from "./http-error.js";
import { vaultPath } from "./obsidian-markdown.js";
import { commitState, planVaultSync } from "./obsidian-plan.js";
import { SessionStore } from "./session-store.js";
import { folderAccess } from "./platform/protected-folders.js";

const MAX_LINKS = 10;
const MAX_ROOTS = 20;
const MAX_NAME_LENGTH = 80;
// Bounds what a browser commit can make us store.
const MAX_REPORTED_ITEMS = 200;
const MAX_REPORTED_TEXT = 300;
const AUTO_EVERY_MS = 5 * 60_000;
const WATCH_DELAY_MS = 3_000;
const UPLOAD_TTL_MS = 10 * 60_000;
const CONFIG_KEY = "@config";

function linkStatus(link, isRunning) {
  return {
    id: link.id,
    mode: link.mode,
    name: link.name,
    path: link.mode === "server" ? link.path : undefined,
    notebookId: link.notebookId,
    auto: Boolean(link.auto),
    createdAt: link.createdAt,
    lastSync: link.lastSync || null,
    lastResult: link.lastResult || null,
    lastError: link.lastError || null,
    noteCount: Object.keys(link.state?.notes || {}).length,
    running: isRunning,
  };
}

// Per-profile vault links, allowed server roots, folder watching.
export class ObsidianSync {
  constructor({ dir, file, notes, files = null, isAdmin = () => false, dataDir = dir, appRoot = process.cwd(), home = os.homedir(), roots = process.env.NOYAU_OBSIDIAN_ROOTS, now = () => Date.now(), log = console, watch = true }) {
    this.store = new SessionStore(file || `${dir}/obsidian-sync.json`);
    this.notes = notes;
    this.files = files;
    this.isAdmin = isAdmin;
    this.protectedDirs = [dataDir, appRoot].filter(Boolean).map((item) => path.resolve(item));
    this.home = path.resolve(home);
    this.envRoots = String(roots || "").split(path.delimiter).map((item) => item.trim()).filter(Boolean);
    this.now = now;
    this.log = log;
    this.watchEnabled = watch;
    this.running = new Map();
    this.watchers = new Map();
    this.uploads = new Map();
    this.timer = null;
  }

  async load() {
    await this.store.load();
  }

  // Automatic server vaults of admins, as [profileId, link] pairs.
  autoServerLinks() {
    const found = [];
    for (const [profileId, state] of this.profiles()) {
      for (const link of state.links || []) {
        if (link.mode === "server" && link.auto && this.isAdmin(profileId)) found.push([profileId, link]);
      }
    }
    return found;
  }

  start(everyMs = 60_000) {
    this.stop();
    for (const [profileId, link] of this.autoServerLinks()) this.watch(profileId, link);
    this.timer = setInterval(() => this.tick().catch((error) => this.log.error?.("[obsidian]", error.message)), everyMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const id of [...this.watchers.keys()]) this.unwatch(id);
  }

  profiles() {
    return Object.entries(this.store.all()).filter(([key]) => key !== CONFIG_KEY);
  }

  state(profileId) {
    return this.store.get(profileId) || { links: [] };
  }

  link(profileId, id) {
    const link = (this.state(profileId).links || []).find((item) => item.id === id);
    if (!link) throw fail("Link not found.", 404);
    return link;
  }

  async patchLink(profileId, id, patch) {
    const state = this.state(profileId);
    await this.store.set(profileId, { ...state, links: (state.links || []).map((link) => (link.id === id ? { ...link, ...patch } : link)) });
  }

  roots() {
    return this.store.get(CONFIG_KEY)?.roots ?? this.envRoots;
  }

  async setRoots(profileId, list) {
    if (!this.isAdmin(profileId)) throw fail("Administrators only.", 403);
    const lines = Array.isArray(list) ? list : String(list || "").split("\n");
    const roots = [];
    for (const raw of lines.map((item) => String(item).trim()).filter(Boolean).slice(0, MAX_ROOTS)) {
      if (!path.isAbsolute(raw)) throw fail(`Root "${raw}": an absolute path is expected.`);
      const real = await fsp.realpath(raw).catch(() => null);
      if (!real || !(await fsp.stat(real)).isDirectory()) throw fail(`Root "${raw}" not found on server.`);
      if (real === path.parse(real).root) throw fail("The disk root cannot be allowed.");
      roots.push(real);
    }
    await this.store.set(CONFIG_KEY, { ...(this.store.get(CONFIG_KEY) || {}), roots: [...new Set(roots)] });
    return this.status(profileId);
  }

  // Vault on the server: inside an allowed root, outside Noyau data and code, not the whole HOME, not hidden.
  async resolveVault(input) {
    const raw = String(input || "").trim();
    if (!raw || raw.includes("\0") || !path.isAbsolute(raw)) throw fail("Absolute vault path expected.");
    const real = await fsp.realpath(raw).catch(() => null);
    if (!real) throw fail("Vault folder not found on server.", 404);
    if (!(await fsp.stat(real)).isDirectory()) throw fail("Vault path must be a folder.");
    const roots = [];
    for (const root of this.roots()) {
      const resolved = await fsp.realpath(root).catch(() => null);
      if (resolved) roots.push(resolved);
    }
    if (!roots.length) throw fail("No allowed root: an administrator must declare one first.", 409);
    if (!roots.some((root) => inside(real, root))) throw fail("This folder is not inside an allowed root.", 403);
    if (real.split(path.sep).some((part) => part.startsWith("."))) throw fail("Hidden folder refused.", 403);
    const home = await fsp.realpath(this.home).catch(() => this.home);
    if (inside(home, real)) throw fail("The entire home folder (or a parent) cannot be used as a vault.", 403);
    for (const dir of this.protectedDirs) {
      const resolved = await fsp.realpath(dir).catch(() => dir);
      if (inside(real, resolved) || inside(resolved, real)) throw fail("Noyau folders cannot be used as a vault.", 403);
    }
    return real;
  }

  status(profileId) {
    const admin = Boolean(this.isAdmin(profileId));
    return {
      admin,
      roots: admin ? this.roots() : undefined,
      links: (this.state(profileId).links || []).map((link) => linkStatus(link, this.running.has(link.id))),
    };
  }

  isServerVaultLinked(vaultDir) {
    return this.profiles().some(([, other]) => (other.links || []).some((link) => link.mode === "server" && link.path === vaultDir));
  }

  async addLink(profileId, input = {}) {
    const state = this.state(profileId);
    if ((state.links || []).length >= MAX_LINKS) throw fail("Too many linked vaults.");
    const mode = input.mode === "server" ? "server" : "browser";
    const notebook = input.notebookId ? this.notes.requireNotebook(String(input.notebookId), profileId, "write") : await this.notes.ensurePersonal(profileId);
    if ((state.links || []).some((link) => link.notebookId === notebook.id)) throw fail("This notebook is already linked to a vault.", 409);
    let vaultDir = null;
    if (mode === "server") {
      if (!this.isAdmin(profileId)) throw fail("Server vaults are restricted to administrators.", 403);
      vaultDir = await this.resolveVault(input.path);
      if (this.isServerVaultLinked(vaultDir)) throw fail("This vault is already linked.", 409);
    }
    const rawName = input.name || (vaultDir ? path.basename(vaultDir) : "") || "Obsidian";
    const name = String(rawName).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
    const link = {
      id: `ob-${crypto.randomBytes(6).toString("hex")}`,
      mode,
      name,
      path: vaultDir,
      notebookId: notebook.id,
      auto: input.auto !== false,
      createdAt: this.now(),
      lastSync: null,
      lastResult: null,
      lastError: null,
      state: { notes: {}, files: {} },
    };
    await this.store.set(profileId, { ...state, links: [...(state.links || []), link] });
    if (mode === "server" && link.auto) this.watch(profileId, link);
    return this.status(profileId).links.find((item) => item.id === link.id);
  }

  async updateLink(profileId, id, input = {}) {
    const link = this.link(profileId, id);
    if (input.auto !== undefined) {
      await this.patchLink(profileId, id, { auto: Boolean(input.auto) });
      if (link.mode === "server" && input.auto) this.watch(profileId, { ...link, auto: true });
      else if (link.mode === "server") this.unwatch(id);
    }
    return this.status(profileId);
  }

  // Unlinking touches neither the notes nor the vault.
  async removeLink(profileId, id) {
    this.link(profileId, id);
    this.unwatch(id);
    const state = this.state(profileId);
    await this.store.set(profileId, { ...state, links: state.links.filter((link) => link.id !== id) });
    return this.status(profileId);
  }

  exclusive(id, work) {
    if (this.running.has(id)) return this.running.get(id);
    const run = work().finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  async finish(profileId, link, result, nextState, errors = []) {
    result.errors.push(...errors);
    const summary = {
      created: result.created,
      updated: result.updated,
      pushed: result.pushed,
      trashed: result.trashed,
      conflicts: result.conflicts.length,
      errors: result.errors.length,
    };
    await this.patchLink(profileId, link.id, { state: nextState, lastSync: this.now(), lastResult: summary, lastError: result.errors[0]?.error || null });
    return result;
  }

  // Server mode: read, plan and write directly on disk.
  async sync(profileId, id) {
    const link = this.link(profileId, id);
    if (link.mode !== "server") throw fail("This vault is on a computer. Start syncing from the browser that selected it.", 409);
    return this.exclusive(id, async () => {
      try {
        // Right rechecked on each pass: a demoted admin loses access to the server's disk.
        if (!this.isAdmin(profileId)) {
          this.unwatch(id);
          throw fail("Server vaults are restricted to administrators.", 403);
        }
        const current = this.link(profileId, id);
        // Said on the vault itself: a skipped pass must not look like a quiet one.
        if (await folderAccess.confirmHeld(current.path)) throw fail("macOS has not allowed Noyau to read this folder. See Settings, macOS permissions.", 409);
        const root = await this.resolveVault(current.path);
        const vault = new LocalVault(root);
        const manifest = { entries: await vault.entries(), read: (file) => vault.read(file), attachmentFolder: await vault.attachmentFolder() };
        const plan = await planVaultSync({ notes: this.notes, files: this.files, profileId, link: current, now: this.now(), vault: manifest });
        const { written, errors } = await applyOps(vault, plan.ops, this.files);
        return await this.finish(profileId, current, plan.result, commitState(plan.state, written), errors);
      } catch (error) {
        await this.patchLink(profileId, id, { lastSync: this.now(), lastError: error.message });
        throw error;
      }
    });
  }

  // Browser mode: manifest + sent contents; returns { need } or { ops, result }. Received contents
  // are kept ten minutes so they aren't sent again on the next turn.
  async plan(profileId, id, { entries = [], uploads = [], attachmentFolder = "/" } = {}) {
    const link = this.link(profileId, id);
    if (link.mode !== "browser") throw fail("This vault is on the server.", 409);
    return this.exclusive(id, async () => {
      const cache = this.isUploadFresh(id) ? this.uploads.get(id).files : new Map();
      const sizes = new Map(entries.map((entry) => [vaultPath(entry.path), entry]));
      for (const upload of uploads) {
        const clean = vaultPath(upload.path);
        if (clean && sizes.has(clean)) cache.set(clean, upload.data);
      }
      this.uploads.set(id, { at: this.now(), files: cache });
      // A cached content is used only while its size still matches the manifest.
      const read = (file) => {
        const data = cache.get(file);
        return data && data.length === sizes.get(file)?.size ? data : null;
      };
      try {
        const current = this.link(profileId, id);
        const plan = await planVaultSync({ notes: this.notes, files: this.files, profileId, link: current, now: this.now(), vault: { entries, read, attachmentFolder } });
        if (plan.need) return { need: plan.need };
        this.uploads.delete(id);
        await this.patchLink(profileId, id, { state: plan.state });
        return { ops: plan.ops, result: plan.result };
      } catch (error) {
        await this.patchLink(profileId, id, { lastSync: this.now(), lastError: error.message });
        throw error;
      }
    });
  }

  isUploadFresh(id) {
    return this.uploads.get(id)?.at > this.now() - UPLOAD_TTL_MS;
  }

  // Abandoned browser passes: their uploaded contents are dropped once expired.
  dropStaleUploads() {
    for (const id of [...this.uploads.keys()]) {
      if (!this.isUploadFresh(id)) this.uploads.delete(id);
    }
  }

  async commit(profileId, id, { written = [], result = null, errors = [] } = {}) {
    const link = this.link(profileId, id);
    const summary = { created: 0, updated: 0, unchanged: 0, pushed: 0, trashed: 0, conflicts: [], errors: [], ...(result || {}) };
    summary.conflicts = Array.isArray(summary.conflicts) ? summary.conflicts.slice(0, MAX_REPORTED_ITEMS) : [];
    summary.errors = Array.isArray(summary.errors) ? summary.errors.slice(0, MAX_REPORTED_ITEMS) : [];
    const failures = (Array.isArray(errors) ? errors : []).slice(0, MAX_REPORTED_ITEMS).map((item) => ({
      path: String(item.path || "").slice(0, MAX_REPORTED_TEXT),
      error: String(item.error || "").slice(0, MAX_REPORTED_TEXT),
    }));
    const confirmed = Array.isArray(written) ? written.slice(0, MAX_VAULT_FILES) : [];
    await this.finish(profileId, link, summary, commitState(link.state || { notes: {}, files: {} }, confirmed), failures);
    return this.status(profileId);
  }

  watch(profileId, link) {
    if (!this.watchEnabled || this.watchers.has(link.id) || !link.path || !this.isAdmin(profileId)) return;
    try {
      const watcher = fs.watch(link.path, { recursive: true, persistent: false }, (_event, name) => {
        // Changes to .obsidian, .trash and our temporary files: ignored.
        if (name && String(name).split(/[\\/]/).some((part) => part.startsWith("."))) return;
        if (!this.isAdmin(profileId)) {
          this.unwatch(link.id);
          return;
        }
        clearTimeout(watcher.timer);
        watcher.timer = setTimeout(() => this.sync(profileId, link.id).catch((error) => this.log.warn?.(`[obsidian] ${error.message}`)), WATCH_DELAY_MS);
        watcher.timer.unref?.();
      });
      watcher.on("error", () => this.unwatch(link.id));
      this.watchers.set(link.id, watcher);
    } catch (error) {
      this.log.warn?.(`[obsidian] cannot watch the vault: ${error.message}`);
    }
  }

  unwatch(id) {
    const watcher = this.watchers.get(id);
    if (!watcher) return;
    clearTimeout(watcher.timer);
    watcher.close();
    this.watchers.delete(id);
  }

  // Fallback pass (lost events, changes made in Noyau): automatic server vaults.
  async tick() {
    this.dropStaleUploads();
    let count = 0;
    for (const [profileId, link] of this.autoServerLinks()) {
      const isRecent = link.lastSync && this.now() - link.lastSync < AUTO_EVERY_MS;
      if (this.running.has(link.id) || isRecent) continue;
      try {
        await this.sync(profileId, link.id);
        count += 1;
      } catch (error) {
        this.log.error?.("[obsidian]", error.message);
      }
    }
    return count;
  }

  async removeProfile(profileId) {
    for (const link of this.state(profileId).links || []) this.unwatch(link.id);
    await this.store.remove(profileId);
  }
}
