// SPDX-License-Identifier: AGPL-3.0-only
import kdbxweb from "kdbxweb";
import { argon2d, argon2id } from "hash-wasm";
import { transferError } from "./bitwarden-crypto.js";

// KeePass databases through kdbxweb (KeeWeb's reader/writer); Argon2 comes from hash-wasm.
// Memory above this is refused: a crafted header could otherwise make the server allocate gigabytes.
export const MAX_ARGON2_KIB = 256 * 1024;
const EXPORT_KDF = { memoryKiB: 64 * 1024, iterations: 3, parallelism: 2 };
const STANDARD = new Set(["Title", "UserName", "Password", "URL", "Notes", "otp"]);
const TOTP_SEED = /^(TimeOtp-Secret(-Base32|-Hex|-Base64)?|TOTP Seed)$/;
const EXTRA_URL = /^KP2A_URL(_\d+)?$/;
const TOTP_SETTINGS = /^(TimeOtp-(Length|Period|Algorithm)|TOTP Settings)$/;

kdbxweb.CryptoEngine.setArgon2Impl(async (password, salt, memory, iterations, length, parallelism, type) => {
  if (memory > MAX_ARGON2_KIB) throw transferError(`This database asks for ${Math.round(memory / 1024)} MiB of key derivation memory; the limit is ${MAX_ARGON2_KIB / 1024} MiB. Lower it in KeePass (Database settings > Security) and export again.`);
  const hash = type === kdbxweb.CryptoEngine.Argon2TypeArgon2id ? argon2id : argon2d;
  const out = await hash({ password: new Uint8Array(password), salt: new Uint8Array(salt), memorySize: memory, iterations, parallelism, hashLength: length, outputType: "binary" });
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
});

// KeePassXC reads TOTP from an otpauth URI in the "otp" field; a bare Base32 secret is wrapped in one.
export function otpUri({ totp, name, username }) {
  const text = String(totp).trim();
  if (/^otpauth:\/\//i.test(text)) return text;
  const issuer = String(name || "Noyau").replace(/:/g, " ");
  const label = encodeURIComponent(username ? `${issuer}:${username}` : issuer);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(text.replace(/\s+/g, "").toUpperCase())}&issuer=${encodeURIComponent(issuer)}`;
}

const credentials = (password, keyFile) => new kdbxweb.Credentials(kdbxweb.ProtectedValue.fromString(String(password || "")), keyFile ? new Uint8Array(keyFile) : null);
const fieldText = (value) => (value instanceof kdbxweb.ProtectedValue ? value.getText() : String(value ?? ""));
const binaryBytes = (binary) => {
  const value = binary && typeof binary === "object" && "hash" in binary ? binary.value : binary;
  if (value instanceof kdbxweb.ProtectedValue) return Buffer.from(value.getBinary());
  return value ? Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value) : null;
};

export const isKdbx = (bytes) => bytes.length > 8 && bytes.readUInt32LE(0) === 0x9aa2d903 && [0xb54bfb67, 0xb54bfb66, 0xb54bfb65].includes(bytes.readUInt32LE(4));

function* walk(group, path, recycleBin) {
  if (recycleBin && group.uuid?.equals(recycleBin)) return;
  for (const entry of group.entries) yield { entry, path };
  for (const child of group.groups) yield* walk(child, path ? `${path}/${child.name}` : child.name, recycleBin);
}

function recordsFromDb(db) {
  const records = [];
  const root = db.getDefaultGroup();
  for (const { entry, path } of walk(root, "", db.meta.recycleBinEnabled ? db.meta.recycleBinUuid : null)) {
    const get = (name) => fieldText(entry.fields.get(name));
    const record = { name: get("Title"), folder: path, username: get("UserName"), email: "", password: get("Password"), url: get("URL"), otherUrls: [], totp: get("otp"), recoveryCodes: "", notes: get("Notes"), fields: [], files: [] };
    for (const [name, value] of entry.fields) {
      if (STANDARD.has(name) || TOTP_SETTINGS.test(name)) continue;
      const text = fieldText(value);
      if (!text) continue;
      if (TOTP_SEED.test(name) && !record.totp) record.totp = text;
      else if (EXTRA_URL.test(name)) record.otherUrls.push(text);
      else record.fields.push({ name, value: text });
    }
    for (const [name, binary] of entry.binaries) {
      const bytes = binaryBytes(binary);
      if (bytes?.length) record.files.push({ name, mime: "application/octet-stream", data: bytes.toString("base64") });
    }
    if (record.name || record.password || record.username || record.url || record.notes) records.push(record);
  }
  return records;
}

async function opened(work) {
  try { return await work(); }
  catch (error) {
    if (error.statusCode) throw error;
    if (error.code === kdbxweb.Consts.ErrorCodes.InvalidKey) throw transferError("Wrong master password (or key file) for this KeePass database.", 403, "password");
    if (error.code === kdbxweb.Consts.ErrorCodes.InvalidVersion || error.code === kdbxweb.Consts.ErrorCodes.Unsupported) throw transferError("This KeePass database version is not supported.");
    throw transferError("This KeePass file is damaged or not a KeePass database.");
  }
}

export async function recordsFromKdbx(bytes, password, keyFile = null) {
  if (!password && !keyFile) throw transferError("This KeePass database is encrypted: enter its master password.", 422, "password");
  const view = new Uint8Array(bytes);
  const db = await opened(() => kdbxweb.Kdbx.load(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength), credentials(password, keyFile)));
  return { records: recordsFromDb(db), skipped: 0 };
}

// KeePass 2 "KeePass XML (2.x)" export: unencrypted, values in clear.
export async function recordsFromKeepassXml(text) {
  const db = await opened(() => kdbxweb.Kdbx.loadXml(String(text), credentials("")));
  return { records: recordsFromDb(db), skipped: 0 };
}

export async function kdbxFromRecords(records, password, { kdf = EXPORT_KDF, name = "Noyau vault" } = {}) {
  const db = kdbxweb.Kdbx.create(credentials(password), name);
  db.setKdf(kdbxweb.Consts.KdfId.Argon2id);
  db.header.kdfParameters.set("M", kdbxweb.VarDictionary.ValueType.UInt64, kdbxweb.Int64.from(kdf.memoryKiB * 1024));
  db.header.kdfParameters.set("I", kdbxweb.VarDictionary.ValueType.UInt64, kdbxweb.Int64.from(kdf.iterations));
  db.header.kdfParameters.set("P", kdbxweb.VarDictionary.ValueType.UInt32, kdf.parallelism);
  const groups = new Map([["", db.getDefaultGroup()]]);
  const groupFor = (path) => {
    if (groups.has(path)) return groups.get(path);
    const at = path.lastIndexOf("/");
    const group = db.createGroup(groupFor(at < 0 ? "" : path.slice(0, at)), at < 0 ? path : path.slice(at + 1));
    groups.set(path, group);
    return group;
  };
  const secret = (value) => kdbxweb.ProtectedValue.fromString(String(value));
  for (const record of records) {
    const entry = db.createEntry(groupFor(record.folder || ""));
    entry.fields.set("Title", record.name);
    entry.fields.set("UserName", record.username || "");
    entry.fields.set("Password", secret(record.password || ""));
    entry.fields.set("URL", record.url || "");
    entry.fields.set("Notes", record.notes || "");
    if (record.totp) entry.fields.set("otp", secret(otpUri(record)));
    (record.otherUrls || []).forEach((url, index) => entry.fields.set(index ? `KP2A_URL_${index}` : "KP2A_URL", url));
    if (record.email) entry.fields.set("email", record.email);
    if (record.recoveryCodes) entry.fields.set("recovery codes", secret(record.recoveryCodes));
    for (const field of record.fields) if (!entry.fields.has(field.name)) entry.fields.set(field.name, secret(field.value));
    for (const file of record.files || []) {
      const bytes = Buffer.from(file.data, "base64");
      entry.binaries.set(file.name, await db.createBinary(kdbxweb.ProtectedValue.fromBinary(new Uint8Array(bytes))));
    }
  }
  return Buffer.from(await db.save());
}
