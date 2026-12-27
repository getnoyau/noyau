// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Bytes of the backup repository: recovery key, key wrapping and sealed blobs. docs/backup-design.md describes the format.
import crypto from "node:crypto";
import { promisify } from "node:util";
import zlib from "node:zlib";

const deflate = promisify(zlib.deflateRaw);
const inflate = promisify(zlib.inflateRaw);

export const FORMAT = 1;
export const CHUNK_BYTES = 4 * 1024 * 1024;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KEY_CHARS = 32;

export const backupError = (code, message, status = 400) => Object.assign(new Error(message), { code, statusCode: status });

function base32(bytes) {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out;
}

function fromBase32(text) {
  let bits = 0, value = 0;
  const out = [];
  for (const char of text) {
    value = ((value << 5) | ALPHABET.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}

const checksum = (bytes) => base32(crypto.createHash("sha256").update(bytes).digest().subarray(0, 3)).slice(0, 4);

/** 160 random bits as eight groups of four characters, plus a checksum group that catches a typing mistake. */
export function newRecoveryKey(bytes = crypto.randomBytes(20)) {
  return `${base32(bytes)}${checksum(bytes)}`.match(/.{4}/g).join("-");
}

/** The secret behind a typed recovery key, or a "wrong-key" error. */
export function parseRecoveryKey(text) {
  const clean = String(text || "").toUpperCase().replace(/[\s-]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1");
  if (clean.length !== KEY_CHARS + 4 || [...clean].some((char) => !ALPHABET.includes(char))) throw backupError("wrong-key", "This is not a recovery key: 9 groups of 4 characters.");
  const bytes = fromBase32(clean.slice(0, KEY_CHARS));
  if (checksum(bytes) !== clean.slice(KEY_CHARS)) throw backupError("wrong-key", "This recovery key has a typing mistake.");
  return bytes;
}

export function encrypt(key, plain, aad) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

export function decrypt(key, box, aad) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, box.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([decipher.update(box.subarray(28)), decipher.final()]);
}

const derive = (secret, salt, info) => Buffer.from(crypto.hkdfSync("sha256", secret, salt, info, 32));

export function wrapKey(recoveryKey, repositoryId, key) {
  return encrypt(derive(parseRecoveryKey(recoveryKey), repositoryId, "noyau-backup-kek"), key, `key:${repositoryId}`).toString("base64");
}

export function unwrapKey(recoveryKey, repositoryId, wrapped) {
  const kek = derive(parseRecoveryKey(recoveryKey), repositoryId, "noyau-backup-kek");
  try { return decrypt(kek, Buffer.from(wrapped, "base64"), `key:${repositoryId}`); }
  catch { throw backupError("wrong-key", "This recovery key does not open this backup."); }
}

/** Seals and names blobs. Without a key the repository is plain: names are content hashes and nothing is encrypted. */
export function createCodec(key = null, repositoryId = "") {
  const idKey = key ? derive(key, repositoryId, "noyau-backup-id") : null;
  return {
    encrypted: Boolean(key),
    /** @param {Buffer} plain @param {string} [space] keeps separate namespaces from sharing a blob */
    id(plain, space = "") {
      const hash = idKey ? crypto.createHmac("sha256", idKey) : crypto.createHash("sha256");
      return hash.update(space).update("\0").update(plain).digest("hex");
    },
    /** @param {Buffer} plain @param {string} aad */
    async seal(plain, aad) {
      const small = plain.length > 64 ? await deflate(plain, { level: 1 }) : null;
      const body = small && small.length < plain.length ? Buffer.concat([Buffer.from([1]), small]) : Buffer.concat([Buffer.from([0]), plain]);
      return key ? encrypt(key, body, aad) : body;
    },
    /** @param {Buffer} box @param {string} aad */
    async open(box, aad) {
      let body;
      try { body = key ? decrypt(key, box, aad) : box; }
      catch { throw backupError("damaged", "A part of this backup is damaged or was changed."); }
      if (body[0] !== 1) return body.subarray(1);
      try { return await inflate(body.subarray(1)); }
      catch { throw backupError("damaged", "A part of this backup is damaged or was changed."); }
    },
  };
}
