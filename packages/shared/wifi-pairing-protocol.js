// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Wi-Fi phone pairing (protocol v1): commitment-based numeric comparison over ephemeral P-256 ECDH.
// Shared by the server (Node WebCrypto) and the app WebView; see docs/audits/wifi-pairing.md.
const subtle = () => globalThis.crypto.subtle;
const encoder = new TextEncoder();
const LABEL = "noyau-pair-v1";
const CODE_DIGITS = 6;
export const NONCE_BYTES = 32;

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text, { length = null, max = 256 } = {}) {
  const value = String(text ?? "");
  if (!value || value.length > Math.ceil(max * 4 / 3) + 4 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid encoding");
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (length !== null && bytes.length !== length) throw new Error("invalid length");
  return bytes;
}

export function randomNonce() {
  return toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES)));
}

// Every field is length-prefixed so two different transcripts never hash to the same input.
function frame(label, fields) {
  const parts = [label, ...fields].map((field) => (typeof field === "string" ? encoder.encode(field) : new Uint8Array(field)));
  const total = parts.reduce((sum, part) => sum + 4 + part.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const part of parts) { view.setUint32(offset, part.length); out.set(part, offset + 4); offset += 4 + part.length; }
  return out;
}

const sha256 = async (bytes) => new Uint8Array(await subtle().digest("SHA-256", bytes));

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

// spki is the base64 SHA-256 of the server certificate's public key, as measured by the phone's own TLS stack.
export async function commitment({ serverNonce, spki, phoneKey, serverKey }) {
  return toBase64Url(await sha256(frame(`${LABEL}/commit`, [fromBase64Url(serverNonce, { length: NONCE_BYTES }), spki, phoneKey, serverKey])));
}

/** @param {{ commitment: string, serverNonce: string, spki: any, phoneKey: any, serverKey: any }} input */
export async function verifyCommitment({ commitment: expected, ...fields }) {
  try { return sameBytes(fromBase64Url(expected, { length: 32 }), fromBase64Url(await commitment(fields), { length: 32 })); } catch { return false; }
}

// 48 bits reduced mod 10^6: the modulo bias is below 2^-28, irrelevant for a one-shot comparison.
export async function comparisonCode({ spki, phoneKey, serverKey, phoneNonce, serverNonce }) {
  const digest = await sha256(frame(`${LABEL}/code`, [spki, phoneKey, serverKey, fromBase64Url(phoneNonce, { length: NONCE_BYTES }), fromBase64Url(serverNonce, { length: NONCE_BYTES })]));
  let value = 0;
  for (let index = 0; index < 6; index += 1) value = value * 256 + digest[index];
  return String(value % 10 ** CODE_DIGITS).padStart(CODE_DIGITS, "0");
}

export const formatCode = (code) => `${String(code).slice(0, 3)} ${String(code).slice(3)}`;

export async function generateKeyPair() {
  const pair = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  return { privateKey: pair.privateKey, publicKey: toBase64Url(await subtle().exportKey("raw", pair.publicKey)) };
}

// Rejects anything that is not an uncompressed point on P-256 (importKey validates the curve point).
export async function importPublicKey(text) {
  const raw = fromBase64Url(text, { length: 65 });
  if (raw[0] !== 4) throw new Error("invalid public key");
  return subtle().importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);
}

export async function transcriptHash({ pairingId, spki, phoneKey, serverKey, phoneNonce, serverNonce }) {
  return sha256(frame(`${LABEL}/transcript`, [pairingId, spki, phoneKey, serverKey, fromBase64Url(phoneNonce, { length: NONCE_BYTES }), fromBase64Url(serverNonce, { length: NONCE_BYTES })]));
}

// AES-256-GCM key from ECDH, salted with the transcript: only the holder of the key that fed the code can open the token.
export async function envelopeKey({ privateKey, peerKey, transcript }) {
  const shared = await subtle().deriveBits({ name: "ECDH", public: await importPublicKey(peerKey) }, privateKey, 256);
  const base = await subtle().importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: transcript, info: encoder.encode(`${LABEL}/token`) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(key, value) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(LABEL) }, key, encoder.encode(JSON.stringify(value)));
  return { iv: toBase64Url(iv), data: toBase64Url(data) };
}

export async function open(key, envelope) {
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64Url(envelope?.iv, { length: 12 }), additionalData: encoder.encode(LABEL) }, key, fromBase64Url(envelope?.data, { max: 16384 }));
  return JSON.parse(new TextDecoder().decode(plain));
}
