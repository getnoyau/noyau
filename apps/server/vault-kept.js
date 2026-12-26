// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./json-file.js";
import { inboxKeys, inboxPrivateKey, openInbox, sealToInbox } from "./vault-crypto.js";

// What a save, an import, a restore or a deletion takes out of the vault stays restorable for 30 days.
// Records sit in the vault file (vault.kept): labels and dates readable, the rest sealed to the vault's inbox key, which
// opens with the master key only. An older Noyau carries that key over a password change, so it loses nothing here.
// Kept files sit beside the vault (<scope>.kept/): 40 MB inside it made every read and save hundreds of times slower.

const KEEP_MS = 30 * 24 * 60 * 60_000;
export const KEPT_FILES_MAX = 40 * 1024 * 1024;
const FIELDS = ["username", "url", "notes"];
const BLOB = /^[0-9a-f-]{36}$/;

const keptError = (message, status, extra = {}) => Object.assign(new Error(message), { statusCode: status, ...extra });

/** Kept files to write before the vault, and to erase after it. */
export const newStage = () => ({ added: [], dropped: [] });

const filesOf = (record) => (record.files || []).filter((file) => file.blob);
const isExpired = (record, now) => Date.parse(record.at) + KEEP_MS <= now;

function sealFile(data) {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(data), cipher.final()]);
  return { key: key.toString("base64"), bytes: Buffer.concat([iv, cipher.getAuthTag(), ct]) };
}

function openFile(key, bytes) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}

/** Keeps what `after` no longer holds of `before`; `after` null is a deletion, which keeps the whole entry. */
export function keepReplaced(vault, stage, { key, entry, before, after, action, actor, at }) {
  const lost = (name, kind) => !after || !Object.hasOwn(after[kind], name);
  const values = Object.fromEntries(Object.entries(before.values || {}).filter(([name, value]) => lost(name, "values") || after.values[name] !== value));
  const files = Object.entries(before.files || {}).filter(([name, file]) => lost(name, "files") || after.files[name].data !== file.data);
  const fields = FIELDS.filter((name) => before[name] && before[name] !== after?.[name]);
  const isRenamed = Boolean(after) && after.service !== entry.service;
  if (after && !Object.keys(values).length && !files.length && !fields.length && !isRenamed) return;

  const content = { values, files: {}, ...Object.fromEntries(fields.map((name) => [name, before[name]])), ...(isRenamed ? { service: entry.service } : {}) };
  if (!after) Object.assign(content, { secretNames: entry.secretNames, requestedBy: entry.requestedBy || null, createdAt: entry.createdAt, ...(entry.exposedAt ? { exposedAt: entry.exposedAt } : {}) });
  const listed = [];
  for (const [name, file] of files) {
    const blob = crypto.randomUUID();
    const sealed = sealFile(Buffer.from(file.data, "base64"));
    stage.added.push({ blob, bytes: sealed.bytes });
    content.files[name] = { mime: file.mime, blob, key: sealed.key };
    listed.push({ name, size: Number(file.size) || 0, blob });
  }
  vault.inbox ||= inboxKeys(key);
  const record = { id: crypto.randomUUID(), entryId: entry.id, service: entry.service, at, actor, action, names: Object.keys(values), files: listed, box: sealToInbox(vault.inbox.publicKey, content) };
  vault.kept = [...(vault.kept || []), record];
}

/** Takes records out of the vault, their files with them, and returns them. */
export function dropKept(vault, stage, matches) {
  const dropped = (vault.kept || []).filter(matches);
  if (!dropped.length) return dropped;
  vault.kept = vault.kept.filter((record) => !dropped.includes(record));
  if (!vault.kept.length) delete vault.kept;
  stage.dropped.push(...dropped.flatMap(filesOf).map((file) => file.blob));
  return dropped;
}

export const expireKept = (vault, stage, now) => dropKept(vault, stage, (record) => isExpired(record, now)).length;

/** Above the limit the oldest kept files leave, never a value, and only once the person has agreed. */
export function makeRoom(vault, stage, { dropOldest }) {
  if (!stage.added.length) return;
  const files = [...vault.kept || []].sort((a, b) => a.at.localeCompare(b.at)).flatMap((record) => filesOf(record).map((file) => ({ file, service: record.service })));
  let total = files.reduce((sum, item) => sum + item.file.size, 0);
  const leaving = [];
  while (total > KEPT_FILES_MAX) { const oldest = files.shift(); total -= oldest.file.size; leaving.push(oldest); }
  if (!leaving.length) return;
  if (!dropOldest) throw keptError("The space for previous files is full. Continuing in the project Vault removes the oldest ones for good.", 409, { code: "keptfull", files: leaving.map(({ file, service }) => ({ name: file.name, service })) });
  for (const { file } of leaving) {
    const unwritten = stage.added.findIndex((item) => item.blob === file.blob);
    if (unwritten >= 0) stage.added.splice(unwritten, 1); else stage.dropped.push(file.blob);
    delete file.blob;
  }
}

/** What the interface shows: values stay out, as in the list of entries. */
export function keptView(vault, key, now) {
  const records = (vault.kept || []).filter((record) => !isExpired(record, now));
  const present = new Set(vault.entries.map((entry) => entry.id));
  const privateKey = records.length ? inboxPrivateKey(key, vault.inbox) : null;
  const kept = records.map((record) => {
    let content = null;
    try { content = openInbox(privateKey, record.box); } catch {}
    const fields = Object.fromEntries(["service", ...FIELDS].filter((name) => content?.[name]).map((name) => [name, content[name]]));
    return {
      id: record.id, entryId: record.entryId, service: record.service, at: record.at, expiresAt: new Date(Date.parse(record.at) + KEEP_MS).toISOString(),
      actor: record.actor, action: record.action, isDeleted: !present.has(record.entryId), isReadable: Boolean(content), fields, secrets: record.names,
      files: (record.files || []).map((file) => ({ name: file.name, size: file.size, isKept: Boolean(file.blob) })),
    };
  });
  return { kept: kept.reverse() };
}

/** "Stripe", or "Stripe (2)" when an entry took the name meanwhile: agents look entries up by name. */
export function freeName(vault, service) {
  const taken = new Set([...vault.entries, ...vault.pending || []].map((entry) => entry.service.toLowerCase()));
  let name = service;
  for (let number = 2; taken.has(name.toLowerCase()); number += 1) name = `${service.slice(0, 74)} (${number})`;
  return name;
}

export const keptInput = {
  read(vault, key, keptId, now) {
    const record = (vault.kept || []).find((item) => item.id === keptId);
    if (!record || isExpired(record, now)) throw keptError("This previous value is no longer kept.", 404);
    try { return { record, content: openInbox(inboxPrivateKey(key, vault.inbox), record.box) }; }
    catch { throw keptError("This previous value is damaged and cannot be read.", 422); }
  },

  /**
   * The save that puts back one kept item, or all of them. `missing` names the files that are gone.
   * @param {any} content
   * @param {Map<string, Buffer>} contents
   * @param {{ secret?: string, field?: string, file?: string }} [pick]
   */
  pick(content, contents, { secret, field, file } = {}) {
    const isAll = !secret && !field && !file;
    const missing = Object.keys(content.files).filter((name) => (isAll || name === file) && !contents.has(name));
    if (!isAll) {
      const isThere = secret ? Object.hasOwn(content.values, secret) : field ? ["service", ...FIELDS].includes(field) && Boolean(content[field]) : contents.has(file);
      if (!isThere) throw keptError("This previous value is no longer kept.", 404);
    }
    const input = {
      values: Object.fromEntries(Object.entries(content.values).filter(([name]) => isAll || name === secret)),
      files: [...contents].filter(([name]) => isAll || name === file).map(([name, data]) => ({ name, mime: content.files[name].mime, data: data.toString("base64") })),
    };
    for (const name of ["service", ...FIELDS]) if (content[name] && (isAll || name === field)) input[name] = content[name];
    return { input, missing };
  },
};

/** The files beside the vault, one folder per vault. */
export class KeptValues {
  constructor(vaultDir) { this.vaultDir = vaultDir; }

  dir(scope) { return path.join(this.vaultDir, `${scope}.kept`); }

  async write(scope, added) {
    if (!added.length) return;
    try { for (const { blob, bytes } of added) await writeFileAtomic(path.join(this.dir(scope), blob), bytes, { dirMode: 0o700 }); }
    catch (error) { await this.erase(scope, added.map((item) => item.blob)); throw error; }
    // The names must be on disk before the vault that relies on them.
    const folder = await fs.open(this.dir(scope), "r").catch(() => null);
    if (folder) { await folder.sync().catch(() => {}); await folder.close(); }
  }

  /** Names and contents of the kept files still there and intact. */
  async read(scope, files) {
    const contents = new Map();
    for (const [name, file] of Object.entries(files)) {
      if (!BLOB.test(file.blob)) continue;
      try { contents.set(name, openFile(file.key, await fs.readFile(path.join(this.dir(scope), file.blob)))); } catch {}
    }
    return contents;
  }

  // Already gone is fine; anything left over goes with the next sweep.
  async erase(scope, blobs) {
    for (const blob of blobs) await fs.rm(path.join(this.dir(scope), blob), { force: true }).catch(() => {});
  }

  async eraseUnnamed(scope, vault) {
    const named = new Set((vault.kept || []).flatMap(filesOf).map((file) => file.blob));
    const present = await fs.readdir(this.dir(scope)).catch(() => []);
    await this.erase(scope, present.filter((name) => !named.has(name) && (BLOB.test(name) || name.endsWith(".tmp"))));
  }
}
