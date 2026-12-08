import crypto from "node:crypto";
import { DEFAULT_PBKDF2_ITERATIONS, KDF_PBKDF2, decryptString, deriveMasterKey, encryptString, stretchKey, transferError } from "./bitwarden-crypto.js";

const TYPE = { login: 1, note: 2, card: 3, identity: 4, sshKey: 5 };
const CARD_FIELDS = [["cardholderName", "cardholder"], ["brand", "brand"], ["number", "card number"], ["expMonth", "expiry month"], ["expYear", "expiry year"], ["code", "security code"]];
const IDENTITY_FIELDS = ["title", "firstName", "middleName", "lastName", "company", "email", "phone", "address1", "address2", "address3", "city", "state", "postalCode", "country", "ssn", "passportNumber", "licenseNumber"];
const SSH_FIELDS = [["privateKey", "private key"], ["publicKey", "public key"], ["keyFingerprint", "fingerprint"]];

const text = (value) => (value === null || value === undefined ? "" : String(value));
const words = (key) => key.replace(/([A-Z])/g, " $1").replace(/(\d)/, " $1").toLowerCase();

export const isBitwardenJson = (json) => Boolean(json && typeof json === "object" && ("encrypted" in json) && (Array.isArray(json.items) || typeof json.data === "string"));

// Password-protected exports carry their own salt and KDF; account-restricted ones can only be read by Bitwarden.
async function decryptExport(json, password) {
  if (!json.passwordProtected) throw transferError("This Bitwarden export is locked to its account: export it again as \"Password protected\" or unencrypted JSON.");
  if (!password) throw transferError("This Bitwarden export is password protected: enter its password.", 422, "password");
  const key = stretchKey(await deriveMasterKey(password, json.salt, json));
  try { decryptString(json.encKeyValidation_DO_NOT_EDIT, key); }
  catch (error) { if (error.code === "mac") throw transferError("Wrong password for this Bitwarden export.", 403, "password"); throw error; }
  try { return JSON.parse(decryptString(json.data, key)); }
  catch (error) { if (error.statusCode) throw error; throw transferError("This Bitwarden export is damaged."); }
}

// One Bitwarden item (export JSON or decrypted server cipher, same field names) -> record.
export function recordFromItem(item, folders = new Map()) {
  const fields = [];
  for (const field of item.fields || []) if (Number(field.type) !== 3 && text(field.value)) fields.push({ name: text(field.name) || "field", value: text(field.value) });
  const record = { name: text(item.name), folder: folders.get(item.folderId) || "", username: "", email: "", password: "", url: "", otherUrls: [], totp: "", recoveryCodes: "", notes: text(item.notes), fields, files: [] };
  const type = Number(item.type);
  if (type === TYPE.login && item.login) {
    const uris = (item.login.uris || []).map((uri) => text(uri?.uri)).filter(Boolean);
    Object.assign(record, { username: text(item.login.username), password: text(item.login.password), totp: text(item.login.totp), url: uris[0] || "", otherUrls: uris.slice(1) });
  } else if (type === TYPE.card && item.card) {
    for (const [key, name] of CARD_FIELDS) if (text(item.card[key])) fields.push({ name, value: text(item.card[key]) });
  } else if (type === TYPE.identity && item.identity) {
    for (const key of IDENTITY_FIELDS) if (text(item.identity[key])) fields.push({ name: words(key), value: text(item.identity[key]) });
    record.username = text(item.identity.username);
  } else if (type === TYPE.sshKey && item.sshKey) {
    for (const [key, name] of SSH_FIELDS) if (text(item.sshKey[key])) fields.push({ name, value: text(item.sshKey[key]) });
  } else if (type !== TYPE.note) return null;
  return record;
}

export async function recordsFromBitwarden(json, password) {
  const plain = json.encrypted ? await decryptExport(json, password) : json;
  if (!Array.isArray(plain?.items)) throw transferError("This Bitwarden export has no items.");
  const folders = new Map((plain.folders || []).map((folder) => [folder.id, text(folder.name)]));
  const records = [];
  let skipped = 0;
  for (const item of plain.items) {
    if (item?.deletedDate) { skipped += 1; continue; }
    const record = recordFromItem(item || {}, folders);
    if (record) records.push(record); else skipped += 1;
  }
  return { records, skipped };
}

export function bitwardenJson(records) {
  const folderIds = new Map();
  for (const record of records) if (record.folder && !folderIds.has(record.folder)) folderIds.set(record.folder, crypto.randomUUID());
  const items = records.map((record) => {
    const fields = [
      ...(record.email ? [{ name: "email", value: record.email, type: 1 }] : []),
      ...(record.recoveryCodes ? [{ name: "recovery codes", value: record.recoveryCodes, type: 1 }] : []),
      ...record.fields.map((field) => ({ name: field.name, value: field.value, type: 1 })),
    ].map((field) => ({ ...field, linkedId: null }));
    return {
      id: crypto.randomUUID(), organizationId: null, folderId: folderIds.get(record.folder) || null, type: TYPE.login, reprompt: 0,
      name: record.name, notes: record.notes || null, favorite: false, fields,
      login: { uris: [record.url, ...(record.otherUrls || [])].filter(Boolean).map((uri) => ({ match: null, uri })), username: record.username || null, password: record.password || null, totp: record.totp || null, fido2Credentials: [] },
      collectionIds: null,
    };
  });
  return { encrypted: false, folders: [...folderIds].map(([name, id]) => ({ id, name })), items };
}

// Same layout as Bitwarden's "Password protected" export, so Bitwarden and Vaultwarden import it back.
export async function encryptedBitwardenJson(records, password, { iterations = DEFAULT_PBKDF2_ITERATIONS } = {}) {
  const salt = crypto.randomBytes(16).toString("base64");
  const kdf = { kdfType: KDF_PBKDF2, kdfIterations: iterations, kdfMemory: null, kdfParallelism: null };
  const key = stretchKey(await deriveMasterKey(password, salt, kdf));
  return {
    encrypted: true, passwordProtected: true, salt, ...kdf,
    encKeyValidation_DO_NOT_EDIT: encryptString(crypto.randomUUID(), key),
    data: encryptString(JSON.stringify(bitwardenJson(records)), key),
  };
}
