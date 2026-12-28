// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Who this machine is in a group of Noyau: an Ed25519 key that signs and an X25519 key that receives sealed keys. Kept
// in <data>/peers, so never copied or restored: a restored or cloned machine is not a member until the owner adds it.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeJsonAtomic } from "../json-file.js";

const SEAL = "noyau-peer-seal-v1";
const spki = (key) => key.export({ type: "spki", format: "der" }).toString("base64url");
const pkcs8 = (key) => key.export({ type: "pkcs8", format: "der" }).toString("base64url");
const publicKey = (text) => crypto.createPublicKey({ key: Buffer.from(text, "base64url"), type: "spki", format: "der" });
const privateKey = (text) => crypto.createPrivateKey({ key: Buffer.from(text, "base64url"), type: "pkcs8", format: "der" });

/** The same object always gives the same bytes, whatever order it was built in. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item === undefined ? null : item)).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function verify(signKey, value, signature) {
  try { return crypto.verify(null, Buffer.from(canonical(value)), publicKey(signKey), Buffer.from(String(signature), "base64url")); } catch { return false; }
}

const secretOf = (secret, ephemeral, boxKey) => Buffer.from(crypto.hkdfSync("sha256", secret, Buffer.from(`${ephemeral}.${boxKey}`), SEAL, 32));

/** Encrypted so that only the holder of `boxKey`'s private half reads it. */
export function sealTo(boxKey, plain) {
  const pair = crypto.generateKeyPairSync("x25519");
  const ephemeral = spki(pair.publicKey);
  const key = secretOf(crypto.diffieHellman({ privateKey: pair.privateKey, publicKey: publicKey(boxKey) }), ephemeral, boxKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [ephemeral, iv.toString("base64url"), data.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}

export class Identity {
  /** @param {{ id: string, signKey: string, signSecret: string, boxKey: string, boxSecret: string }} saved */
  constructor(saved) {
    this.id = saved.id;
    this.signKey = saved.signKey;
    this.boxKey = saved.boxKey;
    this.signer = privateKey(saved.signSecret);
    this.opener = privateKey(saved.boxSecret);
  }

  sign(value) { return crypto.sign(null, Buffer.from(canonical(value)), this.signer).toString("base64url"); }

  unseal(sealed) {
    const [ephemeral, iv, data, tag] = String(sealed).split(".");
    const key = secretOf(crypto.diffieHellman({ privateKey: this.opener, publicKey: publicKey(ephemeral) }), ephemeral, this.boxKey);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]);
  }
}

const loading = new Map();

/** The identity of the Noyau whose data folder this is, made the first time it is asked for. */
export function loadIdentity(dataDir) {
  const file = path.join(dataDir, "peers", "identity.json");
  const read = async () => {
    try { return new Identity(JSON.parse(await fs.readFile(file, "utf8"))); }
    // Anything but "not made yet" is reported: a new identity in its place would leave the group for good.
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const sign = crypto.generateKeyPairSync("ed25519"), box = crypto.generateKeyPairSync("x25519");
    const saved = { id: crypto.randomBytes(12).toString("hex"), signKey: spki(sign.publicKey), signSecret: pkcs8(sign.privateKey), boxKey: spki(box.publicKey), boxSecret: pkcs8(box.privateKey) };
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeJsonAtomic(file, saved, { mode: 0o600 });
    return new Identity(saved);
  };
  let identity = loading.get(file);
  if (!identity) {
    identity = read().finally(() => loading.delete(file));
    loading.set(file, identity);
  }
  return identity;
}
