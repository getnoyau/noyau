// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pairing of two Noyau: the commitment protocol of Wi-Fi phone pairing with its own labels, the source (the Noyau being
// copied) in the phone's place. Each screen shows one half of the code and asks for the half only the other one shows.
import crypto from "node:crypto";
import { fromBase64Url, importPublicKey, NONCE_BYTES } from "../../../packages/shared/wifi-pairing-protocol.js";

export { generateKeyPair, importPublicKey, open, randomNonce, seal } from "../../../packages/shared/wifi-pairing-protocol.js";

const LABEL = "noyau-peer-v1";
export const ROLES = ["keep", "takeover"];

/** Every field is length-prefixed, so two different transcripts never hash to the same input. */
function digest(label, fields) {
  const hash = crypto.createHash("sha256");
  for (const field of [`${LABEL}/${label}`, ...fields]) {
    const bytes = Buffer.from(field);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    hash.update(length).update(bytes);
  }
  return hash.digest();
}

const nonce = (value) => Buffer.from(fromBase64Url(value, { length: NONCE_BYTES }));
/**
 * What both sides agreed on before the code: the certificate, the role and who is who.
 * @typedef {{ spki: string, sourceKey: string, keeperKey: string, role: string, sourceId: string, sourceName: string, keeperId: string, keeperName: string }} Terms
 * @param {Terms} terms
 */
const fixed = ({ spki, sourceKey, keeperKey, role, sourceId, sourceName, keeperId, keeperName }) => [spki, sourceKey, keeperKey, role, sourceId, sourceName, keeperId, keeperName];

/** @param {Terms & { keeperNonce: string }} input */
export const commitment = ({ keeperNonce, ...terms }) => digest("commit", [nonce(keeperNonce), ...fixed(terms)]).toString("base64url");

/** @param {Terms & { commitment: string, keeperNonce: string }} input */
export function verifyCommitment({ commitment: expected, ...input }) {
  try { return crypto.timingSafeEqual(Buffer.from(expected, "base64url"), Buffer.from(commitment(input), "base64url")); } catch { return false; }
}

/** @param {Terms & { sourceNonce: string, keeperNonce: string }} input */
export const comparisonCode = ({ sourceNonce, keeperNonce, ...terms }) => String(digest("code", [...fixed(terms), nonce(sourceNonce), nonce(keeperNonce)]).readUIntBE(0, 6) % 1_000_000_000_000).padStart(12, "0");

/** @param {Terms & { pairingId: string, sourceNonce: string, keeperNonce: string }} input */
export const transcriptHash = ({ pairingId, sourceNonce, keeperNonce, ...terms }) => digest("transcript", [pairingId, ...fixed(terms), nonce(sourceNonce), nonce(keeperNonce)]);

/** AES-256-GCM key from ECDH, salted with the transcript. */
export async function envelopeKey({ privateKey, peerKey, transcript }) {
  const subtle = globalThis.crypto.subtle;
  const shared = await subtle.deriveBits({ name: "ECDH", public: await importPublicKey(peerKey) }, privateKey, 256);
  const base = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(transcript), info: new TextEncoder().encode(`${LABEL}/envelope`) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
