// SPDX-License-Identifier: AGPL-3.0-only
import { Unzip, UnzipInflate } from "fflate";
import { transferError } from "./bitwarden-crypto.js";

// 1Password .1pux: a zip with export.data (JSON). Attached documents live in files/ and are not imported.
const MAX_EXPORT_BYTES = 64 * 1024 * 1024;
const ZIP_CHUNK = 4096;
const LOGIN_CATEGORIES = new Set(["001", "005"]);
const SKIPPED_CATEGORIES = new Set(["006"]); // Documents: the file itself is not in export.data.

export const isZip = (bytes) => bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;

// Streamed in small chunks with a running size check: a zip bomb stops at the limit instead of filling memory.
function readExportData(bytes) {
  const chunks = [];
  let total = 0;
  let found = false;
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (file) => {
    if (file.name !== "export.data") return;
    found = true;
    file.ondata = (error, chunk) => {
      if (error) throw transferError("This .1pux file is damaged.");
      total += chunk.length;
      if (total > MAX_EXPORT_BYTES) throw transferError("This 1Password export is too large.");
      chunks.push(chunk);
    };
    file.start();
  };
  try {
    for (let offset = 0; offset < bytes.length; offset += ZIP_CHUNK) unzip.push(bytes.subarray(offset, offset + ZIP_CHUNK), offset + ZIP_CHUNK >= bytes.length);
  } catch (error) { if (error.statusCode) throw error; throw transferError("This .1pux file is damaged."); }
  if (!found) throw transferError("No export.data in this archive: is it a 1Password .1pux export?");
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw transferError("This 1Password export is damaged."); }
}

// A section field value is an object with one key naming its kind: { concealed: "..." }, { totp: "..." }, { email: { email_address } }...
function fieldValue(value) {
  if (!value || typeof value !== "object") return { kind: "", text: "" };
  const [kind, raw] = Object.entries(value)[0] || [];
  if (raw === null || raw === undefined) return { kind, text: "" };
  if (kind === "email") return { kind, text: String(raw.email_address ?? raw) };
  if (kind === "date" || kind === "monthYear") return { kind, text: String(raw) };
  if (typeof raw === "object") return { kind, text: Object.values(raw).filter((part) => typeof part === "string" && part).join(", ") };
  return { kind, text: String(raw) };
}

function recordFromItem(item, vaultName) {
  const details = item.details || {};
  const overview = item.overview || {};
  const urls = [overview.url, ...(overview.urls || []).map((entry) => entry?.url)].filter(Boolean);
  const record = { name: String(overview.title || ""), folder: vaultName, username: "", email: "", password: String(details.password || ""), url: urls[0] || "", otherUrls: [...new Set(urls.slice(1))].filter((url) => url !== urls[0]), totp: "", recoveryCodes: "", notes: String(details.notesPlain || ""), fields: [], files: [] };
  for (const field of details.loginFields || []) {
    const value = String(field?.value ?? "");
    if (!value) continue;
    if (field.designation === "username" && !record.username) record.username = value;
    else if (field.designation === "password" && !record.password) record.password = value;
    else if (field.fieldType !== "B" && field.fieldType !== "C") record.fields.push({ name: field.name || field.id || "field", value });
  }
  for (const section of details.sections || []) {
    for (const field of section.fields || []) {
      const { kind, text } = fieldValue(field.value);
      if (!text) continue;
      const title = String(field.title || field.id || "");
      if (kind === "totp" && !record.totp) record.totp = text;
      else if (kind === "email" && !record.email) record.email = text;
      else if (/recovery|backup code/i.test(title) && !record.recoveryCodes) record.recoveryCodes = text;
      else record.fields.push({ name: [section.title, title].filter(Boolean).join(" ").trim() || kind, value: text });
    }
  }
  if (!LOGIN_CATEGORIES.has(item.categoryUuid) && !record.username && record.email) record.username = record.email;
  return record;
}

export function recordsFrom1pux(bytes) {
  const data = readExportData(bytes);
  const records = [];
  let skipped = 0;
  for (const account of data.accounts || []) {
    for (const vault of account.vaults || []) {
      const vaultName = String(vault.attrs?.name || "");
      for (const item of vault.items || []) {
        if (item.state === "archived" || item.trashed || SKIPPED_CATEGORIES.has(item.categoryUuid)) { skipped += 1; continue; }
        records.push(recordFromItem(item, vaultName));
      }
    }
  }
  return { records, skipped };
}
