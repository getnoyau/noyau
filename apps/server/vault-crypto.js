// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";

// Sealing used by the credential vault (vault.js) and by the previous values it keeps (vault-kept.js).

export function seal(key, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

export function open(key, box) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(box.iv, "base64"));
  decipher.setAuthTag(Buffer.from(box.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(box.ct, "base64")), decipher.final()]).toString("utf8"));
}

export const vaultError = (message, status = 400) => Object.assign(new Error(message), { statusCode: status });
export const locked = () => vaultError("Vault locked: the founder must unlock it in Noyau (project Vault tab).", 423);

// The master key only: seal() also serves other stores, whose key may be a text.
// lock() erases the key in place: nothing is ever sealed or judged with an erased one.
export const isErased = (key) => !key.some((byte) => byte !== 0);

export function sealWithMaster(key, value) {
  if (isErased(key)) throw locked();
  return seal(key, value);
}

/** The content of an entry an earlier version sealed with an erased key, or null. */
export function openErased(box) {
  try { return open(Buffer.alloc(32), box); } catch { return null; }
}

// Inbox: entries saved while the vault is locked are sealed to an X25519 public key whose private half is itself
// sealed with the master key, so only an unlock opens them (same protection as the entries).
export function inboxKeys(key) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("x25519");
  return { publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"), privateKey: sealWithMaster(key, privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")) };
}

function inboxCipherKey(privateKey, publicKey, salt) {
  const shared = crypto.diffieHellman({ privateKey, publicKey });
  return Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.from(salt, "base64"), "noyau-vault-inbox-v1", 32));
}

export function sealToInbox(publicKeyB64, value) {
  const recipient = crypto.createPublicKey({ key: Buffer.from(publicKeyB64, "base64"), format: "der", type: "spki" });
  const ephemeral = crypto.generateKeyPairSync("x25519");
  const salt = crypto.randomBytes(16).toString("base64");
  const key = inboxCipherKey(ephemeral.privateKey, recipient, salt);
  const box = seal(key, value);
  key.fill(0);
  return { epk: ephemeral.publicKey.export({ type: "spki", format: "der" }).toString("base64"), salt, ...box };
}

export function openInbox(privateKey, box) {
  const sender = crypto.createPublicKey({ key: Buffer.from(box.epk, "base64"), format: "der", type: "spki" });
  const key = inboxCipherKey(privateKey, sender, box.salt);
  try { return open(key, box); } finally { key.fill(0); }
}

/** The private half of the inbox, readable with the master key only. */
export function inboxPrivateKey(key, inbox) {
  return crypto.createPrivateKey({ key: Buffer.from(open(key, inbox.privateKey), "base64"), format: "der", type: "pkcs8" });
}
