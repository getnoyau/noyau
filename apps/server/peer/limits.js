// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What the keeper accepts from a source. Everything from the other machine is outside input.
import net from "node:net";

export const MB = 1024 * 1024;
export const LIMITS = {
  objectBytes: 20 * MB,
  manifestBytes: 128 * MB,
  objects: 1_000_000,
  concurrent: 4,
  perMinute: 1200,
  /** One answer of the hash check: what a slow disk reads well within the caller's patience. */
  hashBytes: 256 * MB,
  hashMs: 10_000,
  /** Always left free on the disk that receives. */
  freeFloorBytes: 2048 * MB,
  quotaBytes: 50 * 1024 * MB,
  /** Proposed to a new pairing when half of what is left would be less, so that the tenth one is not given crumbs. */
  quotaStartBytes: 5 * 1024 * MB,
  /** Less room than this left to promise: the pairing is refused rather than given a size no copy fits in. */
  quotaMinBytes: 1024 * MB,
};

// The layout of a backup repository, and nothing else: a name is checked here before it becomes a path.
const OBJECT = /^(repo\.json|packs\/([0-9a-f]{2})\/(\2[0-9a-f]{30})|index\/[0-9a-f]{32}|blobs\/([0-9a-f]{2})\/(\4[0-9a-f]{62})|snapshots\/[\w-]{1,80}|damaged\/[\w-]{1,80})$/;
const FOLDER = /^(index|snapshots|damaged|packs|blobs|packs\/[0-9a-f]{2}|blobs\/[0-9a-f]{2})$/;
export const isObjectName = (name) => typeof name === "string" && OBJECT.test(name);
export const isFolderName = (name) => typeof name === "string" && FOLDER.test(name);
export const objectLimit = (name) => (/^(snapshots|damaged)\//.test(name) ? LIMITS.manifestBytes : LIMITS.objectBytes);

/** Local network and VPN (Tailscale and the like included), never a public address. */
export function isPeerAddress(value) {
  let ip = String(value || "").toLowerCase();
  if (ip.startsWith("::ffff:") && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (net.isIPv6(ip)) return ip === "::1" || /^fe[89ab]/.test(ip) || /^f[cd]/.test(ip);
  return false;
}

export class PeerError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.statusCode = status; this.code = code; }
}
