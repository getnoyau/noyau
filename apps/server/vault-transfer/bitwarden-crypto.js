// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { argon2id } from "hash-wasm";

// Bitwarden key derivation and "EncString" format (type 2: AES-256-CBC + HMAC-SHA256), as used by
// password-protected exports and by the server API (Vaultwarden). Types 0 and 1 are legacy and refused.
export const KDF_PBKDF2 = 0;
export const KDF_ARGON2ID = 1;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
const MAX_ARGON2_MIB = 1024;

export const transferError = (message, status = 400, code = null) => Object.assign(new Error(message), { statusCode: status, ...(code ? { code } : {}) });

const pbkdf2 = (password, salt, iterations) => new Promise((resolve, reject) => crypto.pbkdf2(password, salt, iterations, 32, "sha256", (error, key) => error ? reject(error) : resolve(key)));

// Master key (32 bytes) from a password and a salt string: PBKDF2-SHA256, or Argon2id over SHA-256(salt).
export async function deriveMasterKey(password, salt, { kdfType = KDF_PBKDF2, kdfIterations, kdfMemory, kdfParallelism } = {}) {
  const secret = Buffer.from(String(password).normalize("NFC"), "utf8");
  const iterations = Number(kdfIterations);
  if (Number(kdfType) === KDF_ARGON2ID) {
    const memory = Number(kdfMemory);
    const parallelism = Number(kdfParallelism);
    if (!(iterations >= 1 && iterations <= 100 && memory >= 1 && memory <= MAX_ARGON2_MIB && parallelism >= 1 && parallelism <= 16)) throw transferError("Unsupported Argon2 settings in this export.");
    const saltHash = crypto.createHash("sha256").update(String(salt), "utf8").digest();
    return Buffer.from(await argon2id({ password: secret, salt: saltHash, iterations, memorySize: memory * 1024, parallelism, hashLength: 32, outputType: "binary" }));
  }
  if (Number(kdfType) !== KDF_PBKDF2) throw transferError("Unsupported key derivation in this export.");
  if (!(iterations >= 5000 && iterations <= MAX_PBKDF2_ITERATIONS)) throw transferError("Unsupported PBKDF2 iteration count in this export.");
  return pbkdf2(secret, Buffer.from(String(salt), "utf8"), iterations);
}

// HKDF-Expand with one block, as Bitwarden "stretches" a 32-byte key into encryption and MAC keys.
const expand = (key, info) => crypto.createHmac("sha256", key).update(Buffer.concat([Buffer.from(info, "utf8"), Buffer.from([1])])).digest();
export const stretchKey = (key) => ({ enc: expand(key, "enc"), mac: expand(key, "mac") });
export const splitKey = (bytes) => {
  if (bytes.length !== 64) throw transferError("Unexpected key length.");
  return { enc: bytes.subarray(0, 32), mac: bytes.subarray(32) };
};

export function encryptBytes(bytes, key) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", key.enc, iv);
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const mac = crypto.createHmac("sha256", key.mac).update(Buffer.concat([iv, data])).digest();
  return `2.${iv.toString("base64")}|${data.toString("base64")}|${mac.toString("base64")}`;
}

export const encryptString = (text, key) => encryptBytes(Buffer.from(String(text), "utf8"), key);

export function decryptBytes(encString, key) {
  const match = /^2\.([^|]+)\|([^|]+)\|([^|]+)$/.exec(String(encString || ""));
  if (!match) throw transferError("Unsupported encrypted value.", 400, "format");
  const [iv, data, mac] = match.slice(1).map((part) => Buffer.from(part, "base64"));
  const expected = crypto.createHmac("sha256", key.mac).update(Buffer.concat([iv, data])).digest();
  if (mac.length !== expected.length || !crypto.timingSafeEqual(mac, expected)) throw transferError("Wrong password or damaged file.", 403, "mac");
  const decipher = crypto.createDecipheriv("aes-256-cbc", key.enc, iv);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export const decryptString = (encString, key) => decryptBytes(encString, key).toString("utf8");

// Types 3 and 4 (RSA-OAEP with SHA-256 or SHA-1): organization keys shared with a user's private key.
export function decryptRsa(encString, privateKeyDer) {
  const match = /^([34])\.([^|]+)/.exec(String(encString || ""));
  if (!match) throw transferError("Unsupported shared key.", 400, "format");
  const key = crypto.createPrivateKey({ key: privateKeyDer, format: "der", type: "pkcs8" });
  return crypto.privateDecrypt({ key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: match[1] === "3" ? "sha256" : "sha1" }, Buffer.from(match[2], "base64"));
}
