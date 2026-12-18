// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Noyau Connect protocol: outbound tunnel instance <-> relay. Shared by the Noyau server (Node) and the relay (Workers).
// Binary frame: [type u8][stream u32 BE][payload]. Control messages: JSON text. No dependency, standard Web API.

export const PROTOCOL_VERSION = 1;
export const FRAME = Object.freeze({
  REQ_HEAD: 1, REQ_BODY: 2, REQ_END: 3,
  RES_HEAD: 4, RES_BODY: 5, RES_END: 6,
  RESET: 7,
  WS_OPEN: 8, WS_ACCEPT: 9, WS_TEXT: 10, WS_BINARY: 11, WS_CLOSE: 12,
  CREDIT: 13,
});
export const MAX_CHUNK = 64 * 1024;
// Per-stream window: the sender sends no more than this without an ack (CREDIT), the relay never keeps a whole file in memory.
export const STREAM_WINDOW = 1024 * 1024;
export const CREDIT_STEP = 256 * 1024;
export const CLOSE = Object.freeze({
  AUTH: 4401, // signature, clock or replay rejected
  PAYMENT: 4402, // abonnement inactif
  REVOKED: 4403, // instance removed from the account
  REPLACED: 4409, // a more recent connection of the same instance took its place
  QUOTA: 4429, // monthly quota exceeded
  PROTOCOL: 4400,
});
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * @param {number} type
 * @param {number} stream
 * @param {Uint8Array | string | object} [payload]
 */
export function encodeFrame(type, stream, payload = new Uint8Array(0)) {
  const body = payload instanceof Uint8Array ? payload : typeof payload === "string" ? encoder.encode(payload) : encoder.encode(JSON.stringify(payload));
  const frame = new Uint8Array(5 + body.byteLength);
  frame[0] = type;
  new DataView(frame.buffer).setUint32(1, stream >>> 0);
  frame.set(body, 5);
  return frame;
}

export function decodeFrame(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < 5) throw new Error("Frame too short.");
  const type = bytes[0];
  if (!(/** @type {number[]} */ (Object.values(FRAME))).includes(type)) throw new Error(`Unknown frame type: ${type}.`);
  return { type, stream: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1), payload: bytes.subarray(5) };
}

export const frameJson = (payload) => JSON.parse(decoder.decode(payload));
export const creditPayload = (bytes) => encodeFrame(FRAME.CREDIT, 0, String(bytes)).subarray(5);
export const creditValue = (payload) => Math.max(0, Math.min(STREAM_WINDOW, Number(decoder.decode(payload)) || 0));

// Headers never forwarded from one side to the other: hop-by-hop, or reserved to the relay.
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length",
  "sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-accept"]);
const RESERVED_PREFIX = /^(?:cf-|x-forwarded-|x-real-ip$|x-nh-|x-noyau-home-|cdn-loop$|true-client-ip$)/i;
export function forwardableHeaders(entries) {
  const out = [];
  for (const [rawKey, value] of entries) {
    const key = String(rawKey).toLowerCase();
    if (HOP.has(key) || RESERVED_PREFIX.test(key)) continue;
    out.push([key, String(value)]);
    if (out.length >= 200) break;
  }
  return out;
}

// An instance never sets a cookie for the other subdomains of the relay ("cookie tossing" attack).
export function hostOnlyCookie(value) {
  return String(value).split(";").filter((part, index) => index === 0 || !/^\s*domain\s*=/i.test(part)).join(";");
}

// Messages signed by the instance Ed25519 key. Each context has its prefix: a signature is never valid elsewhere.
export const signedMessage = {
  pairStart: ({ publicKey, name, timestamp, nonce }) => `noyau-home/pair-start/v1\n${publicKey}\n${name}\n${timestamp}\n${nonce}`,
  pairPoll: ({ pairingId, timestamp, nonce }) => `noyau-home/pair-poll/v1\n${pairingId}\n${timestamp}\n${nonce}`,
  tunnel: ({ instanceId, timestamp, nonce }) => `noyau-home/tunnel/v1\n${instanceId}\n${timestamp}\n${nonce}`,
  request: ({ method, path, instanceId, timestamp, nonce, bodyHash }) => `noyau-home/request/v1\n${method}\n${path}\n${instanceId}\n${timestamp}\n${nonce}\n${bodyHash}`,
};

export const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const PUBLIC_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/; // Ed25519 brute, base64url
export const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{86}$/;
export const INSTANCE_ID_PATTERN = /^ins_[a-z0-9]{20}$/;
export const PAIRING_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
export const PAIRING_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{4}-?[A-HJ-NP-Z2-9]{4}$/;
export const normalizePairingCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(.{4})(.{4})$/, "$1-$2");

export function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64url(text) {
  const binary = atob(String(text).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(text).length + 3) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
export async function sha256Hex(data) {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export async function verifyEd25519(publicKey, signature, message) {
  if (!PUBLIC_KEY_PATTERN.test(publicKey) || !SIGNATURE_PATTERN.test(signature)) return false;
  try {
    const key = await crypto.subtle.importKey("raw", fromBase64url(publicKey), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, fromBase64url(signature), encoder.encode(message));
  } catch { return false; }
}
export function freshTimestamp(timestamp, now = Date.now()) {
  const value = Number(timestamp);
  return Number.isSafeInteger(value) && Math.abs(now - value) <= CLOCK_SKEW_MS;
}
// Short fingerprint shown on both sides during pairing: the user checks they approve their own machine.
export async function keyFingerprint(publicKey) {
  const hex = (await sha256Hex(fromBase64url(publicKey))).slice(0, 16).toUpperCase();
  return hex.match(/.{4}/g).join(" ");
}
