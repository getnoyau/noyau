// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Noyau Connect end-to-end channel: crypto core shared by the instance (Node), the mobile app (WebView) and the desktop app (Electron main).
// The relay only carries opaque records. Handshake (SIGMA-style, server-authenticated):
//   C -> S  ClientHello  [1][ver][e_c:32][n_c:32]
//   S -> C  ServerHello  [2][ver][e_s:32][id:32][sig:64]   sig = Ed25519_id(LABEL_SIG || h), h = SHA-256(LABEL || ClientHello || e_s || id)
//   keys    HKDF-SHA256(X25519(e_c, e_s), salt = h) -> c2s, s2c (AES-256-GCM)
//   records [3][AES-GCM(counter nonce)] ; strict per-direction counters: any replay, reorder, drop or tamper fails authentication.
// id is the instance's Ed25519 identity, pinned by the client (QR code from the instance, or first use). Ephemeral keys give forward secrecy.
import { base64url, fromBase64url, keyFingerprint, PUBLIC_KEY_PATTERN } from "./noyau-home-protocol.js";

export const E2E_PATH = "/__noyau-home/e2e";
const E2E_VERSION = 1;
const E2E_MESSAGE = Object.freeze({ CLIENT_HELLO: 1, SERVER_HELLO: 2, RECORD: 3 });
const LABEL = "noyau-home/e2e/v1";
const LABEL_SIG = "noyau-home/e2e/v1/server-auth\n";
const LABEL_KEYS = "noyau-home/e2e/v1/keys";
const CLIENT_HELLO_SIZE = 66;
const SERVER_HELLO_SIZE = 2 + 32 + 32 + 64;
// Leaves room for 2^63 records per direction; never reached in practice, but enforced.
const MAX_COUNTER = 2n ** 63n;

const encoder = new TextEncoder();
const subtle = () => {
  const value = globalThis.crypto?.subtle;
  if (!value) throw new E2eError("unsupported", "WebCrypto unavailable.");
  return value;
};

export class E2eError extends Error {
  constructor(code, message) { super(message || code); this.name = "E2eError"; this.code = code; }
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.byteLength; }
  return out;
};
const bytesOf = (data) => (data instanceof Uint8Array ? data : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data));
const equal = (left, right) => {
  if (left.byteLength !== right.byteLength) return false;
  let diff = 0;
  for (let index = 0; index < left.byteLength; index++) diff |= left[index] ^ right[index];
  return diff === 0;
};
const sha256 = async (data) => new Uint8Array(await subtle().digest("SHA-256", data));

// Older WebViews lack X25519 or Ed25519 in WebCrypto: the app then falls back visibly instead of failing obscurely.
export async function e2eSupported() {
  try {
    const pair = await subtle().generateKey({ name: "X25519" }, false, ["deriveBits"]);
    await subtle().importKey("raw", new Uint8Array(32).fill(1), { name: "Ed25519" }, false, ["verify"]);
    return Boolean(/** @type {CryptoKeyPair} */ (pair).publicKey);
  } catch { return false; }
}

async function ephemeral() {
  let pair;
  try { pair = /** @type {CryptoKeyPair} */ (await subtle().generateKey({ name: "X25519" }, false, ["deriveBits"])); }
  catch { throw new E2eError("unsupported", "X25519 unavailable in this WebCrypto."); }
  return { privateKey: pair.privateKey, publicKey: new Uint8Array(await subtle().exportKey("raw", pair.publicKey)) };
}

async function deriveSession(privateKey, peerPublic, transcript, role) {
  const peer = await subtle().importKey("raw", peerPublic, { name: "X25519" }, false, []);
  let shared;
  try { shared = new Uint8Array(await subtle().deriveBits({ name: "X25519", public: peer }, privateKey, 256)); }
  catch { throw new E2eError("protocol", "Invalid ephemeral key."); }
  // Low-order peer points give an all-zero secret: refuse them.
  if (shared.every((byte) => byte === 0)) throw new E2eError("protocol", "Invalid ephemeral key.");
  const ikm = await subtle().importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const bits = new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: transcript, info: encoder.encode(LABEL_KEYS) }, ikm, 512));
  const importAes = (raw) => subtle().importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  const [c2s, s2c] = await Promise.all([importAes(bits.slice(0, 32)), importAes(bits.slice(32))]);
  bits.fill(0); shared.fill(0);
  return role === "client" ? new E2eSession(c2s, s2c) : new E2eSession(s2c, c2s);
}

function nonceFor(counter) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setBigUint64(4, counter);
  return iv;
}
const RECORD_AAD = new Uint8Array([E2E_MESSAGE.RECORD, E2E_VERSION]);

// One direction pair of keys. seal/open are serialised so records leave and are checked in counter order.
class E2eSession {
  constructor(sendKey, receiveKey) {
    this.sendKey = sendKey; this.receiveKey = receiveKey;
    this.sendCounter = 0n; this.receiveCounter = 0n;
    /** @type {Promise<unknown>} */
    this.sendChain = Promise.resolve();
    /** @type {Promise<unknown>} */
    this.receiveChain = Promise.resolve();
    this.broken = false;
  }

  seal(plaintext) {
    const run = async () => {
      if (this.broken) throw new E2eError("closed", "Channel closed.");
      if (this.sendCounter >= MAX_COUNTER) throw new E2eError("exhausted", "Too many records.");
      const iv = nonceFor(this.sendCounter++);
      const sealed = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: RECORD_AAD }, this.sendKey, bytesOf(plaintext)));
      return concat(new Uint8Array([E2E_MESSAGE.RECORD]), sealed);
    };
    const result = this.sendChain.then(run);
    this.sendChain = result.catch(() => {});
    return result;
  }

  open(record) {
    const run = async () => {
      if (this.broken) throw new E2eError("closed", "Channel closed.");
      const bytes = bytesOf(record);
      if (bytes.byteLength < 17 || bytes[0] !== E2E_MESSAGE.RECORD) { this.broken = true; throw new E2eError("protocol", "Unexpected message."); }
      const iv = nonceFor(this.receiveCounter);
      try {
        const plain = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv, additionalData: RECORD_AAD }, this.receiveKey, bytes.subarray(1)));
        this.receiveCounter++;
        return plain;
      } catch {
        // A single bad record ends the channel: no oracle, no resynchronisation.
        this.broken = true;
        throw new E2eError("decrypt", "Record failed authentication.");
      }
    };
    const result = this.receiveChain.then(run);
    this.receiveChain = result.catch(() => {});
    return result;
  }

  close() { this.broken = true; }
}

const transcriptOf = (clientHello, serverEphemeral, identity) => sha256(concat(encoder.encode(LABEL), clientHello, serverEphemeral, identity));
const signedPayload = (transcript) => concat(encoder.encode(LABEL_SIG), transcript);

export async function createClientHello() {
  const keys = await ephemeral();
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const hello = concat(new Uint8Array([E2E_MESSAGE.CLIENT_HELLO, E2E_VERSION]), keys.publicKey, nonce);
  return { hello, state: { hello, privateKey: keys.privateKey } };
}

// pinnedKey: base64url Ed25519 identity, or "" to accept the first one (trust on first use; the caller stores it).
export async function finishClientHandshake(state, serverHello, { pinnedKey = "" } = {}) {
  const bytes = bytesOf(serverHello);
  if (bytes.byteLength !== SERVER_HELLO_SIZE || bytes[0] !== E2E_MESSAGE.SERVER_HELLO) throw new E2eError("protocol", "Unexpected handshake reply.");
  if (bytes[1] !== E2E_VERSION) throw new E2eError("version", "Unsupported channel version.");
  const serverEphemeral = bytes.slice(2, 34); const identity = bytes.slice(34, 66); const signature = bytes.slice(66);
  const identityKey = base64url(identity);
  // presentedKey: shown to the user as a fingerprint to compare; pinned only after an explicit match, and its signature is still checked on the next handshake.
  if (pinnedKey && !equal(fromBase64url(pinnedKey), identity)) throw Object.assign(new E2eError("key-mismatch", "The instance key differs from the pinned key."), { presentedKey: identityKey });
  const transcript = await transcriptOf(state.hello, serverEphemeral, identity);
  let valid = false;
  try {
    const key = await subtle().importKey("raw", identity, { name: "Ed25519" }, false, ["verify"]);
    valid = await subtle().verify({ name: "Ed25519" }, key, signature, signedPayload(transcript));
  } catch (error) {
    if (error instanceof E2eError) throw error;
    throw new E2eError("unsupported", "Ed25519 unavailable in this WebCrypto.");
  }
  if (!valid) throw new E2eError("bad-signature", "Handshake signature is invalid.");
  const session = await deriveSession(state.privateKey, serverEphemeral, transcript, "client");
  return { session, identity: identityKey, fingerprint: await keyFingerprint(identityKey) };
}

// sign(bytes) -> Uint8Array Ed25519 signature by the instance identity; identityKey: its base64url public key.
export async function respondToClientHello(clientHello, { identityKey, sign }) {
  const bytes = bytesOf(clientHello);
  if (bytes.byteLength !== CLIENT_HELLO_SIZE || bytes[0] !== E2E_MESSAGE.CLIENT_HELLO) throw new E2eError("protocol", "Unexpected handshake message.");
  if (bytes[1] !== E2E_VERSION) throw new E2eError("version", "Unsupported channel version.");
  if (!PUBLIC_KEY_PATTERN.test(String(identityKey || ""))) throw new E2eError("protocol", "Instance identity missing.");
  const identity = fromBase64url(identityKey);
  const keys = await ephemeral();
  const transcript = await transcriptOf(bytes, keys.publicKey, identity);
  const signature = bytesOf(await sign(signedPayload(transcript)));
  if (signature.byteLength !== 64) throw new E2eError("protocol", "Bad signature length.");
  const session = await deriveSession(keys.privateKey, bytes.slice(2, 34), transcript, "server");
  return { reply: concat(new Uint8Array([E2E_MESSAGE.SERVER_HELLO, E2E_VERSION]), keys.publicKey, identity, signature), session };
}

export const isE2ePath = (value) => {
  try { return new URL(String(value || "/"), "http://x").pathname === E2E_PATH; } catch { return false; }
};
