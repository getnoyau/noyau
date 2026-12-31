// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { transferError } from "./bitwarden-crypto.js";
import { encryptedBitwardenJson } from "./bitwarden.js";
import { recordFromVault } from "./entry.js";

// "Update my Bitwarden": one encrypted file for several vaults, one folder per project. The export is noted on each
// vault only once the browser says it has the file.
const STAGE_TTL_MS = 10 * 60_000;
const MIN_PASSWORD = 8;
const MODES = new Set(["new", "all"]);

// The keys of a stored vault that the last export lacks, or holds in an older version. Readable without unlocking.
export function notExported(stored) {
  return (stored?.entries || []).filter((entry) => entry.data && stored.exported?.[entry.id] !== entry.updatedAt);
}

const folderOf = (project) => `Noyau/${project.replace(/[\\/]+/g, "-")}`;

export class VaultBackup {
  constructor({ vault, audit = async () => {}, now = () => Date.now() }) {
    Object.assign(this, { vault, audit, now });
    this.staged = new Map();
  }

  async pendingCount(vaults) {
    let count = 0;
    for (const { scope } of vaults) count += notExported(await this.vault.read(scope)).length;
    return { count };
  }

  // vaults: [{ scope, projectId, name, token }]. A vault this page has not unlocked is named and left out.
  async collect(vaults, mode) {
    if (!MODES.has(mode)) throw transferError("Unknown export choice.");
    const projects = [];
    const locked = [];
    for (const { scope, projectId, name, token } of vaults) {
      const stored = await this.vault.read(scope);
      if (!stored) continue;
      let decrypted;
      try { decrypted = await this.vault.decryptedEntries(scope, token); }
      catch (error) { if (error.statusCode !== 423) throw error; locked.push(name); continue; }
      const marks = stored.exported || {};
      const entries = [];
      const unreadable = [];
      for (const meta of stored.entries.filter((entry) => entry.data)) {
        const entry = decrypted.find((item) => item.id === meta.id);
        if (!entry) { unreadable.push(meta.service); continue; }
        if (mode === "new" && marks[meta.id] === meta.updatedAt) continue;
        entries.push({ entry, updatedAt: meta.updatedAt, wasExported: Boolean(marks[meta.id]) });
      }
      projects.push({ scope, projectId, name, entries, unreadable });
    }
    return { projects, locked };
  }

  async plan(vaults, mode) {
    const { projects, locked } = await this.collect(vaults, mode);
    return {
      locked,
      total: projects.reduce((sum, project) => sum + project.entries.length, 0),
      projects: projects.filter((project) => project.entries.length || project.unreadable.length).map((project) => ({
        name: project.name,
        count: project.entries.length,
        // Bitwarden's import never updates: each of these makes a second copy.
        doubled: project.entries.filter((item) => item.wasExported).map((item) => item.entry.service),
        files: project.entries.flatMap((item) => Object.keys(item.entry.files).map((file) => `${item.entry.service}: ${file}`)),
        unreadable: project.unreadable,
      })),
    };
  }

  async export(vaults, { profileId, mode, password }) {
    if (String(password || "").length < MIN_PASSWORD) throw transferError(`Export password too short (${MIN_PASSWORD} characters minimum).`);
    const { projects } = await this.collect(vaults, mode);
    const records = projects.flatMap((project) => project.entries.map((item) => ({ ...recordFromVault(item.entry), folder: folderOf(project.name) })));
    if (!records.length) throw transferError("There is nothing to export.", 409);
    const data = Buffer.from(JSON.stringify(await encryptedBitwardenJson(records, password), null, 2)).toString("base64");
    for (const [id, stage] of this.staged) if (stage.expiresAt <= this.now()) this.staged.delete(id);
    const exportId = crypto.randomUUID();
    const marks = projects.filter((project) => project.entries.length).map((project) => ({ scope: project.scope, projectId: project.projectId, ids: Object.fromEntries(project.entries.map((item) => [item.entry.id, item.updatedAt])) }));
    this.staged.set(exportId, { profileId, marks, expiresAt: this.now() + STAGE_TTL_MS });
    return { exportId, fileName: "noyau-to-bitwarden.json", mime: "application/json", data, entries: records.length };
  }

  async done(profileId, exportId) {
    const stage = this.staged.get(exportId);
    if (!stage || stage.profileId !== profileId) throw transferError("This export is no longer pending: export again.", 410);
    this.staged.delete(exportId);
    for (const { scope, projectId, ids } of stage.marks) {
      await this.vault.markExported(scope, ids);
      await this.audit({ profileId, action: "vault.export", projectId, details: { format: "bitwarden-encrypted", entries: Object.keys(ids).length, plain: false } });
    }
    return { ok: true };
  }
}
