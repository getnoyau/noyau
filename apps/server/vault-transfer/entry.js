// SPDX-License-Identifier: AGPL-3.0-only
import { credentialEntry } from "../mission-browser/secrets.js";

// Imports and exports reuse the mission browser's credential shape (credentialEntry): vault entry fields plus named secret values.
// Every importer produces records { name, folder, username, email, password, url, otherUrls, totp, recoveryCodes,
// notes, fields: [{ name, value }], files: [{ name, mime, data }] }; exporters read the same records back.
export const VALUE_KEYS = Object.freeze({ password: "password", email: "email", totp: "totp", recoveryCodes: "recovery codes" });
const MAX_NOTES_CHARS = 5000;
const MAX_VALUE_CHARS = 20_000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 20;
const SECRET_NAME = /^[\w .@:/+-]{1,64}$/;

const clean = (value, maxChars) => String(value ?? "").trim().slice(0, maxChars);

// Vault secret names allow letters, digits and " .@:/+-": other characters become spaces, clashes get a number.
export function secretName(raw, taken) {
  const base = String(raw ?? "").replace(/[^\w .@:/+-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "field";
  let name = base;
  for (let index = 2; taken.has(name.toLowerCase()) || !SECRET_NAME.test(name); index += 1) name = `${base} ${index}`.slice(0, 64);
  taken.add(name.toLowerCase());
  return name;
}

export function hostOf(url) {
  const text = String(url || "").trim();
  if (!text) return "";
  try { return new URL(/^[a-z][\w+.-]*:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, "").toLowerCase(); }
  catch { return ""; }
}

// A record from any importer, ready for VaultService.save; values never leave the server.
export function vaultInput(record) {
  const name = clean(record.name, 80) || hostOf(record.url) || clean(record.username, 80) || "Imported entry";
  const base = credentialEntry({ ...record, name });
  const taken = new Set(Object.keys(base.values));
  for (const field of record.fields || []) {
    const value = String(field?.value ?? "");
    if (!value) continue;
    base.values[secretName(field.name, taken)] = value.slice(0, MAX_VALUE_CHARS);
  }
  const extraUrls = (record.otherUrls || []).map((url) => clean(url, 500)).filter((url) => url && url !== base.url);
  if (extraUrls.length) base.notes = `${base.notes}${base.notes ? "\n\n" : ""}Other URLs:\n${extraUrls.join("\n")}`.slice(0, MAX_NOTES_CHARS);
  const files = [];
  for (const file of record.files || []) {
    const size = Buffer.byteLength(String(file?.data || ""), "base64");
    if (!file?.name || !size || size > MAX_FILE_BYTES || files.length >= MAX_FILES) continue;
    files.push({ name: String(file.name).replace(/[\\/\x00-\x1f]/g, "_").slice(0, 120), mime: file.mime || "application/octet-stream", data: file.data });
  }
  return { ...base, files };
}

// Decrypted vault entry -> record for the exporters.
export function recordFromVault(entry) {
  const values = { ...(entry.values || {}) };
  const take = (key) => { const value = values[key]; delete values[key]; return value || ""; };
  return {
    name: entry.service,
    folder: "",
    username: entry.username || "",
    url: entry.url || "",
    notes: entry.notes || "",
    password: take(VALUE_KEYS.password),
    email: take(VALUE_KEYS.email),
    totp: take(VALUE_KEYS.totp),
    recoveryCodes: take(VALUE_KEYS.recoveryCodes),
    fields: Object.entries(values).map(([name, value]) => ({ name, value: String(value) })),
    files: Object.entries(entry.files || {}).map(([name, file]) => ({ name, mime: file.mime, data: file.data })),
  };
}
