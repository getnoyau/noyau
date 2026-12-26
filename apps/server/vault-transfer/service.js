// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { transferError } from "./bitwarden-crypto.js";
import { bitwardenJson, encryptedBitwardenJson } from "./bitwarden.js";
import { pullFromBitwardenServer } from "./bitwarden-server.js";
import { csvFromRecords } from "./csv.js";
import { hostOf, recordFromVault, vaultInput } from "./entry.js";
import { readImport } from "./formats.js";
import { kdbxFromRecords } from "./keepass.js";

// Import is two steps: the file is read into server memory and only labels go back for the preview; the commit
// then writes the chosen entries. Staged values never touch disk or logs, and expire with the vault session.
const STAGE_TTL_MS = 10 * 60_000;
const MAX_STAGED = 20;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const MIN_EXPORT_PASSWORD = 8;
const ACTIONS = new Set(["add", "update", "skip"]);
export const EXPORT_FORMATS = {
  "bitwarden-encrypted": { file: "noyau-vault.bitwarden.json", mime: "application/json", plain: false },
  kdbx: { file: "noyau-vault.kdbx", mime: "application/octet-stream", plain: false },
  "bitwarden-json": { file: "noyau-vault.bitwarden.plain.json", mime: "application/json", plain: true },
  csv: { file: "noyau-vault.plain.csv", mime: "text/csv", plain: true },
};

const matchKey = (entry) => `${hostOf(entry.url) || String(entry.service || "").trim().toLowerCase()}\n${String(entry.username || "").trim().toLowerCase()}`;
const sameValues = (left, right) => {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => right[key] === left[key]);
};

export class VaultTransfer {
  constructor({ vault, audit = async () => {}, now = () => Date.now(), fetchImpl = fetch }) {
    Object.assign(this, { vault, audit, now, fetchImpl });
    this.staged = new Map();
    this.heavy = Promise.resolve();
  }

  // Key derivations (Argon2, PBKDF2) one at a time: two large imports at once would double the memory peak.
  exclusive(work) {
    const run = this.heavy.then(work, work);
    this.heavy = run.catch(() => {});
    return run;
  }

  sweep() {
    const now = this.now();
    for (const [id, stage] of this.staged) if (stage.expiresAt <= now || !this.vault.session(stage.scope)) this.staged.delete(id);
  }

  async preview(scope, token, { profileId, data, password, keyFile, source, server }) {
    this.vault.requireUi(scope, token);
    let read;
    if (source === "bitwarden-server") {
      if (!(await this.vault.settings(scope)).serverPull) throw transferError("Pulling from a Bitwarden server is off: turn it on in this vault's import settings.", 403);
      read = await this.exclusive(async () => ({ format: "bitwarden-server", ...await pullFromBitwardenServer({ ...server, deviceId: this.deviceId(scope), fetchImpl: this.fetchImpl }) }));
    } else {
      const bytes = Buffer.from(String(data || ""), "base64");
      if (!bytes.length) throw transferError("Choose a file to import.");
      if (bytes.length > MAX_IMPORT_BYTES) throw transferError("This file is too large (10 MB maximum).", 413);
      const keyBytes = keyFile ? Buffer.from(String(keyFile), "base64") : null;
      read = await this.exclusive(() => readImport({ bytes, password, keyFile: keyBytes?.length ? keyBytes : null }));
    }
    if (read.records.length > MAX_ENTRIES) throw transferError(`Too many entries (${MAX_ENTRIES} maximum per import).`);
    const inputs = read.records.map(vaultInput);
    const existing = await this.vault.decryptedEntries(scope, token);
    const byKey = new Map(existing.map((entry) => [matchKey(entry), entry]));
    const seen = new Map();
    const entries = inputs.map((input, index) => {
      const key = matchKey(input);
      const match = byKey.get(key);
      const twin = seen.get(key);
      seen.set(key, index);
      let status = "new";
      if (twin !== undefined && sameValues(inputs[twin].values, input.values)) status = "repeated";
      else if (match) status = sameValues(match.values, input.values) && match.notes === input.notes ? "duplicate" : "conflict";
      return { index, service: input.service, username: input.username, url: input.url, folder: read.records[index].folder || "", secrets: Object.keys(input.values), files: input.files.map((file) => file.name), status, match: match ? { id: match.id, service: match.service } : null };
    });
    this.sweep();
    if (this.staged.size >= MAX_STAGED) this.staged.delete(this.staged.keys().next().value);
    const importId = crypto.randomUUID();
    this.staged.set(importId, { scope, profileId, format: read.format, inputs, matches: entries.map((entry) => entry.match?.id || null), expiresAt: this.now() + STAGE_TTL_MS });
    return { importId, format: read.format, entries, skipped: read.skipped || 0, expiresAt: new Date(this.now() + STAGE_TTL_MS).toISOString() };
  }

  discard(scope, importId) {
    const stage = this.staged.get(importId);
    if (stage?.scope === scope) this.staged.delete(importId);
    return { ok: true };
  }

  async commit(scope, token, { profileId, projectId, importId, choices, dropOldest = false }) {
    this.vault.requireUi(scope, token);
    this.sweep();
    const stage = this.staged.get(importId);
    if (!stage || stage.scope !== scope || stage.profileId !== profileId) throw transferError("This import preview expired: choose the file again.", 410);
    const picked = [];
    let skipped = 0;
    stage.inputs.forEach((input, index) => {
      const action = ACTIONS.has(choices?.[index]) ? choices[index] : "skip";
      if (action === "skip") { skipped += 1; return; }
      const id = action === "update" ? stage.matches[index] : null;
      if (action === "update" && !id) { picked.push(input); return; }
      picked.push(id ? { ...input, id } : input);
    });
    this.staged.delete(importId);
    let result = { created: 0, updated: 0 };
    try { if (picked.length) result = await this.vault.saveMany(scope, token, picked, { action: "import", format: stage.format, skipped }, { dropOldest }); }
    // Nothing was written: the same preview can be confirmed again.
    catch (error) { if (error.code === "keptfull") this.staged.set(importId, stage); throw error; }
    await this.audit({ profileId, action: "vault.import", projectId, details: { format: stage.format, created: result.created, updated: result.updated, skipped } });
    return { ...result, skipped };
  }

  // Encrypted formats need an export password; plain ones need the master password again (or a passkey, checked by the route).
  async export(scope, token, { profileId, projectId, format, password, reauthenticated = false }) {
    const spec = EXPORT_FORMATS[format];
    if (!spec) throw transferError("Unknown export format.");
    this.vault.requireUi(scope, token);
    if (spec.plain && !reauthenticated) throw transferError("Confirm with your master password or a passkey before a plain export.", 428, "reauth");
    if (!spec.plain && String(password || "").length < MIN_EXPORT_PASSWORD) throw transferError(`Export password too short (${MIN_EXPORT_PASSWORD} characters minimum).`);
    const records = (await this.vault.decryptedEntries(scope, token)).map(recordFromVault);
    const unreadable = (await this.vault.entries(scope, token)).filter((entry) => entry.isUnreadable).map((entry) => entry.service);
    const bytes = await this.exclusive(async () => {
      if (format === "bitwarden-encrypted") return Buffer.from(JSON.stringify(await encryptedBitwardenJson(records, password), null, 2));
      if (format === "kdbx") return kdbxFromRecords(records, password);
      if (format === "bitwarden-json") return Buffer.from(JSON.stringify(bitwardenJson(records), null, 2));
      return Buffer.from(csvFromRecords(records));
    });
    const files = records.reduce((count, record) => count + record.files.length, 0);
    await this.vault.log(scope, { action: "export", actor: "fondateur", format, entries: records.length });
    await this.audit({ profileId, action: "vault.export", projectId, details: { format, entries: records.length, plain: spec.plain } });
    return { fileName: spec.file, mime: spec.mime, data: bytes.toString("base64"), entries: records.length, filesLeftOut: format === "kdbx" ? 0 : files, ...(unreadable.length ? { unreadable } : {}) };
  }

  // A stable device id per vault lets Vaultwarden recognise Noyau instead of mailing a new-device alert each time.
  deviceId(scope) {
    return crypto.createHash("sha256").update(`noyau-vault-device\n${scope}`).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, "$1-$2-$3-$4-$5");
  }
}
