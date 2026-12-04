// SPDX-License-Identifier: AGPL-3.0-only
// Noyau runner protocol: a single tunnel (WebSocket on Noyau's HTTPS port) that multiplexes streams in both directions.
// Binary frame: [type u8][stream u32 BE][payload]. Stream 0 carries the JSON control messages.
// Dependency-free: shared as is by the server and by the runner installed on another machine.
import { Duplex } from "node:stream";

export const PROTOCOL_VERSION = 1;
export const FRAME = Object.freeze({ CONTROL: 1, OPEN: 2, OPEN_OK: 3, OPEN_FAIL: 4, DATA: 5, ACK: 6, END: 7, RESET: 8 });
export const MAX_CHUNK = 64 * 1024;
export const WINDOW = 1024 * 1024;
export const MAX_STREAMS = 256;
const HEADER = 5;

export function encodeFrame(type, stream, payload = null) {
  const body = payload == null ? Buffer.alloc(0) : Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload));
  const frame = Buffer.allocUnsafe(HEADER + body.length);
  frame.writeUInt8(type, 0);
  frame.writeUInt32BE(stream >>> 0, 1);
  body.copy(frame, HEADER);
  return frame;
}

export function decodeFrame(data) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (buffer.length < HEADER) throw new Error("Frame too short.");
  const type = buffer.readUInt8(0);
  if (!Object.values(FRAME).includes(type)) throw new Error(`Unknown frame type: ${type}.`);
  return { type, stream: buffer.readUInt32BE(1), payload: buffer.subarray(HEADER) };
}

const json = (payload) => { try { return JSON.parse(payload.toString("utf8") || "{}"); } catch { return {}; } };

// A tunnel stream, usable like a socket: pipe() to a local service or an incoming connection.
class TunnelStream extends Duplex {
  constructor(mux, id, info) {
    super({ allowHalfOpen: true, highWaterMark: MAX_CHUNK * 4 });
    Object.assign(this, { mux, id, info, credit: WINDOW, unacked: 0, waiting: null, bytesIn: 0, bytesOut: 0, opened: false });
  }

  _write(chunk, _encoding, callback) {
    const send = (offset) => {
      if (this.destroyed) return callback(new Error("Stream closed."));
      if (offset >= chunk.length) return callback();
      if (this.credit <= 0) { this.waiting = () => send(offset); return; }
      const size = Math.min(MAX_CHUNK, this.credit, chunk.length - offset);
      this.credit -= size;
      this.bytesOut += size;
      this.mux.send(FRAME.DATA, this.id, chunk.subarray(offset, offset + size));
      send(offset + size);
    };
    send(0);
  }

  _final(callback) {
    if (!this.mux.closed) this.mux.send(FRAME.END, this.id);
    this.sentEnd = true;
    this.mux.settle(this);
    callback();
  }

  _read() { this.acknowledge(); }

  acknowledge() {
    if (!this.unacked || this.mux.closed || this.destroyed) return;
    const amount = Buffer.allocUnsafe(4);
    amount.writeUInt32BE(this.unacked, 0);
    this.unacked = 0;
    this.mux.send(FRAME.ACK, this.id, amount);
  }

  receive(chunk) {
    this.bytesIn += chunk.length;
    this.unacked += chunk.length;
    if (this.push(chunk) && this.unacked >= WINDOW / 4) this.acknowledge();
  }

  grant(amount) {
    this.credit += amount;
    const resume = this.waiting;
    this.waiting = null;
    resume?.();
  }

  // An error is only emitted if someone listens for it: an orphan stream must never crash the process.
  fail(message) { this.reset = true; this.destroy(message && this.listenerCount("error") ? new Error(message) : undefined); }

  _destroy(error, callback) {
    if (!this.mux.closed && !this.reset && this.mux.streams.has(this.id)) this.mux.send(FRAME.RESET, this.id, error?.message || "");
    this.mux.streams.delete(this.id);
    this.mux.onStreamClosed?.(this);
    callback(error);
  }
}

// Symmetric multiplexer. `send` sends a raw frame; `onOpen(stream, request)` decides whether to accept a stream coming from the other side.
export class Mux {
  constructor({ send, initiator, onControl = () => {}, onOpen = null, onStreamClosed = null }) {
    Object.assign(this, { sendRaw: send, onControl, onOpen, onStreamClosed, closed: false });
    this.streams = new Map();
    this.pending = new Map();
    // Server: even streams; runner: odd streams. Both sides can open without collision.
    this.nextId = initiator === "server" ? 2 : 1;
  }

  send(type, stream, payload) { if (!this.closed) this.sendRaw(encodeFrame(type, stream, payload)); }
  control(message) { this.send(FRAME.CONTROL, 0, message); }

  open(request, { timeout = 15_000 } = {}) {
    if (this.closed) return Promise.reject(Object.assign(new Error("Runner disconnected."), { code: "disconnected" }));
    if (this.streams.size >= MAX_STREAMS) return Promise.reject(new Error("Too many streams open on this runner."));
    const id = this.nextId;
    this.nextId += 2;
    const stream = new TunnelStream(this, id, request);
    this.streams.set(id, stream);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); stream.destroy(); reject(new Error("The runner did not respond in time.")); }, timeout);
      timer.unref?.();
      this.pending.set(id, { resolve: () => { clearTimeout(timer); stream.opened = true; resolve(stream); }, reject: (error) => { clearTimeout(timer); stream.reset = true; stream.destroy(); reject(error); } });
      this.send(FRAME.OPEN, id, request);
    });
  }

  settle(stream) {
    if (stream.sentEnd && stream.gotEnd) { this.streams.delete(stream.id); stream.destroy(); }
  }

  receive(data) {
    let frame;
    try { frame = decodeFrame(data); } catch { return; }
    const { type, stream: id, payload } = frame;
    if (type === FRAME.CONTROL) return this.onControl(json(payload));
    if (type === FRAME.OPEN) return this.accept(id, json(payload));
    const pending = this.pending.get(id);
    if (type === FRAME.OPEN_OK && pending) { this.pending.delete(id); return pending.resolve(); }
    if (type === FRAME.OPEN_FAIL && pending) { this.pending.delete(id); this.streams.delete(id); return pending.reject(Object.assign(new Error(json(payload).error || "Stream open refused."), { code: json(payload).code })); }
    const stream = this.streams.get(id);
    if (!stream) return;
    if (type === FRAME.DATA) stream.receive(Buffer.from(payload));
    else if (type === FRAME.ACK && payload.length >= 4) stream.grant(payload.readUInt32BE(0));
    else if (type === FRAME.END) { stream.gotEnd = true; stream.push(null); this.settle(stream); }
    else if (type === FRAME.RESET) { this.streams.delete(id); stream.fail(payload.toString("utf8")); }
  }

  async accept(id, request) {
    // The other side picks identifiers of the other parity: any other identifier is abuse.
    if ((id % 2) === (this.nextId % 2) || this.streams.has(id)) return;
    const refuse = (error, code = "refused") => this.send(FRAME.OPEN_FAIL, id, { error, code });
    if (!this.onOpen) return refuse("This endpoint does not accept streams.");
    if (this.streams.size >= MAX_STREAMS) return refuse("Too many open streams.", "busy");
    const stream = new TunnelStream(this, id, request);
    this.streams.set(id, stream);
    try {
      await this.onOpen(stream, request);
      if (stream.destroyed) return;
      stream.opened = true;
      this.send(FRAME.OPEN_OK, id);
    } catch (error) {
      this.streams.delete(id);
      stream.reset = true;
      stream.destroy();
      refuse(error.message || "Stream open refused.", error.code || "refused");
    }
  }

  close(reason = "Runner disconnected.") {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(new Error(reason));
    this.pending.clear();
    for (const stream of this.streams.values()) stream.fail(reason);
    this.streams.clear();
  }
}

// Shared resource as the runner machine declares it: the allowlist is authoritative on both sides.
export const RESOURCE_KINDS = new Set(["tcp", "mcp-stdio", "shell"]);
const RESOURCE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function normalizeResource(value) {
  if (!value || typeof value !== "object") return null;
  const id = String(value.id || "").toLowerCase();
  const kind = String(value.kind || "");
  if (!RESOURCE_ID.test(id) || !RESOURCE_KINDS.has(kind)) return null;
  const label = String(value.label || id).trim().slice(0, 60) || id;
  const app = value.app ? String(value.app).slice(0, 30) : null;
  if (kind === "tcp") {
    const target = parseTarget(value.target);
    if (!target) return null;
    return { id, kind, label, app, target: `${target.host}:${target.port}`, protocol: value.protocol === "http" ? "http" : "tcp" };
  }
  if (kind === "mcp-stdio") {
    const command = String(value.command || "").trim();
    if (!command) return null;
    return { id, kind, label, app, command, args: Array.isArray(value.args) ? value.args.map(String).slice(0, 40) : [] };
  }
  return { id, kind, label, app };
}

export function parseTarget(value) {
  const match = String(value || "").trim().match(/^(?:\[([0-9a-fA-F:]+)\]|([a-zA-Z0-9.-]+)):(\d{1,5})$/);
  if (!match) return null;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  return { host: match[1] || match[2], port };
}

// Runner files distributed by Noyau; their combined fingerprint triggers the automatic update.
export const RUNNER_FILES = Object.freeze(["protocol.mjs", "ws-client.mjs", "noyau-runner.mjs"]);

export async function bundleHash(read) {
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256");
  for (const name of RUNNER_FILES) hash.update(`${name}\0`).update(await read(name)).update("\0");
  return hash.digest("hex").slice(0, 16);
}

// Release signing key, pinned here so a runner only installs updates signed by it (release-keys/allowed_signers).
export const RELEASE_SIGNING_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKSqXBlRvS1SpIJHlBggbRdTlGZ3vTLBBYMe2/O9SCtH";
export const BUNDLE_SIGNATURE_FILE = "bundle.sig";
export const BUNDLE_NAMESPACE = "noyau-runner";

// Text signed at release time: full SHA-256 of every runner file, in RUNNER_FILES order.
export async function bundleManifest(read) {
  const { createHash } = await import("node:crypto");
  let manifest = "noyau-runner-bundle 1\n";
  for (const name of RUNNER_FILES) manifest += `${createHash("sha256").update(await read(name)).digest("hex")}  ${name}\n`;
  return manifest;
}

function sshFields(buffer, count) {
  const fields = [];
  let offset = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 4 > buffer.length) throw new Error("truncated");
    const size = buffer.readUInt32BE(offset);
    if (offset + 4 + size > buffer.length) throw new Error("truncated");
    fields.push(buffer.subarray(offset + 4, offset + 4 + size));
    offset += 4 + size;
  }
  return { fields, rest: buffer.subarray(offset) };
}

const sshString = (value) => { const data = Buffer.from(value); const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, data]); };

/** Verifies an armored `ssh-keygen -Y sign` signature (SSHSIG, ed25519 only) of message against publicKey ("ssh-ed25519 AAAA…"). */
export async function verifySshSignature({ message, signature, publicKey, namespace }) {
  const crypto = await import("node:crypto");
  try {
    const armored = String(signature).match(/-----BEGIN SSH SIGNATURE-----([\s\S]+?)-----END SSH SIGNATURE-----/);
    const blob = Buffer.from(armored[1].replace(/\s+/g, ""), "base64");
    if (blob.subarray(0, 6).toString("latin1") !== "SSHSIG" || blob.readUInt32BE(6) !== 1) return false;
    const { fields: [signerKey, signedNamespace, reserved, hashAlgorithm, signatureBlob] } = sshFields(blob.subarray(10), 5);
    const pinned = Buffer.from(String(publicKey).trim().split(/\s+/)[1] || "", "base64");
    if (!pinned.length || !signerKey.equals(pinned) || signedNamespace.toString() !== namespace) return false;
    const { fields: [keyType, rawKey] } = sshFields(pinned, 2);
    const { fields: [signatureType, rawSignature] } = sshFields(signatureBlob, 2);
    if (keyType.toString() !== "ssh-ed25519" || signatureType.toString() !== "ssh-ed25519" || rawKey.length !== 32) return false;
    const algorithm = hashAlgorithm.toString();
    if (algorithm !== "sha512" && algorithm !== "sha256") return false;
    const digest = crypto.createHash(algorithm).update(message).digest();
    const signed = Buffer.concat([Buffer.from("SSHSIG"), sshString(namespace), sshString(reserved), sshString(algorithm), sshString(digest)]);
    const key = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: rawKey.toString("base64url") }, format: "jwk" });
    return crypto.verify(null, signed, key, rawSignature);
  } catch {
    return false;
  }
}

/** True when signature is the release key's signature of these runner files. */
export async function verifyBundle(read, signature, publicKey = RELEASE_SIGNING_KEY) {
  return verifySshSignature({ message: await bundleManifest(read), signature, publicKey, namespace: BUNDLE_NAMESPACE });
}

// Public view of a resource (what Noyau shows and forwards): never the full command of a local MCP.
export function publicResource(resource) {
  return { id: resource.id, kind: resource.kind, label: resource.label, app: resource.app || null, ...(resource.kind === "tcp" ? { target: resource.target, protocol: resource.protocol } : {}) };
}
