// SPDX-License-Identifier: AGPL-3.0-only
// Phone pairing: a phone on the private network runs the commitment protocol
// (packages/shared/wifi-pairing-protocol.js), every signed-in Noyau page shows its name and code, and the person who
// allows it, after comparing the code, signs the phone in to their own account. One request at a time.
import crypto from "node:crypto";
import { commitment, comparisonCode, envelopeKey, generateKeyPair, importPublicKey, randomNonce, seal, transcriptHash, fromBase64Url, NONCE_BYTES } from "../../packages/shared/wifi-pairing-protocol.js";

const REQUEST_MS = 2 * 60 * 1000;
const LIMIT_WINDOW_MS = 10 * 60 * 1000;
const PER_IP_LIMIT = 5;
const GLOBAL_LIMIT = 20;
const REFUSED_BLOCK_MS = 10 * 60 * 1000;
// After a refusal nobody may ask for a minute: changing address must not bring the popup straight back.
const REFUSED_QUIET_MS = 60 * 1000;
// A waiting phone asks every 2 s; a minute's budget stays well above that and far below anything useful for scanning.
const READY_LIMIT_PER_MINUTE = 60;
const SEEN_KEYS_MAX = 500;

export class PairingError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const cleanDevice = (value) => String(value || "").replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Phone";
const keyFingerprint = (key) => crypto.createHash("sha256").update(String(key)).digest("hex");

export class WifiPairing {
  constructor({ spki, issue, audit = () => {}, enabled = () => true, notify = () => {}, now = Date.now, requestMs = REQUEST_MS, perIpLimit = PER_IP_LIMIT, globalLimit = GLOBAL_LIMIT } = {}) {
    Object.assign(this, { spki, issue, audit, enabled, notify, now, requestMs, perIpLimit, globalLimit });
    this.quietUntil = 0;
    this.request = null;
    this.attempts = [];
    this.blocked = new Map();
    this.seenKeys = new Map();
    this.delivered = new Map();
    this.readyHits = new Map();
  }

  #expire() {
    const at = this.now();
    if (this.request && this.request.expiresAt <= at) {
      this.audit("wifi-pairing.expired", { device: this.request.device, ip: this.request.ip });
      this.request = null;
    }
    this.attempts = this.attempts.filter((item) => item.at > at - LIMIT_WINDOW_MS);
    for (const [ip, until] of this.blocked) if (until <= at) this.blocked.delete(ip);
    for (const [key, until] of this.seenKeys) if (until <= at) this.seenKeys.delete(key);
    for (const [id, item] of this.delivered) if (item.until <= at) this.delivered.delete(id);
  }

  // What every signed-in page shows: the request waiting for an answer, if any.
  status() {
    this.#expire();
    const request = this.request;
    return {
      enabled: Boolean(this.enabled()),
      request: request?.state === "awaiting" ? { id: request.id, device: request.device, code: request.code, expiresAt: request.expiresAt } : null,
    };
  }

  #limit(ip) {
    const at = this.now();
    if (this.blocked.has(ip)) return "blocked";
    if (this.attempts.filter((item) => item.ip === ip).length >= this.perIpLimit) return "ip";
    if (this.attempts.length >= this.globalLimit) return "global";
    this.attempts.push({ ip, at });
    return null;
  }

  // Waiting phone: may a new request start? Does not spend the start attempts.
  ready({ ip }) {
    this.#expire();
    if (!this.enabled()) throw new PairingError(403, "pairing-disabled", "Wi-Fi pairing is disabled on this server.");
    const at = this.now();
    const hits = (this.readyHits.get(ip) || []).filter((time) => time > at - 60_000);
    if (hits.length >= READY_LIMIT_PER_MINUTE) throw new PairingError(429, "rate-limited", "Too many attempts. Try again later.");
    hits.push(at);
    this.readyHits.set(ip, hits);
    if (this.readyHits.size > SEEN_KEYS_MAX) this.readyHits.delete(this.readyHits.keys().next().value);
    return { open: !this.request && this.quietUntil <= at };
  }

  async start({ phoneKey, device, ip }) {
    this.#expire();
    const label = cleanDevice(device);
    if (!this.enabled()) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "disabled" }); throw new PairingError(403, "pairing-disabled", "Wi-Fi pairing is disabled on this server."); }
    const limited = this.#limit(ip);
    if (limited) { this.audit("wifi-pairing.rate-limited", { ip, device: label, scope: limited }); throw new PairingError(429, "rate-limited", "Too many attempts. Try again later."); }
    // A phone asking again replaces its own pending request; another one waits its turn.
    if (this.request && (this.request.ip !== ip || this.request.state === "deciding")) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "busy" }); throw new PairingError(409, "busy", "Another request is in progress. Try again in two minutes."); }
    if (this.quietUntil > this.now()) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "quiet" }); throw new PairingError(409, "busy", "A request was just declined. Try again in a minute."); }
    try { await importPublicKey(phoneKey); } catch { this.audit("wifi-pairing.refused", { ip, device: label, reason: "bad-key" }); throw new PairingError(400, "bad-key", "Invalid phone key."); }
    const seen = keyFingerprint(phoneKey);
    if (this.seenKeys.has(seen)) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "replay" }); throw new PairingError(409, "replay", "Request already used. Start again from the phone."); }
    if (this.seenKeys.size >= SEEN_KEYS_MAX) this.seenKeys.delete(this.seenKeys.keys().next().value);
    this.seenKeys.set(seen, this.now() + LIMIT_WINDOW_MS);
    const spki = await this.spki();
    if (!spki) throw new PairingError(503, "no-tls", "Le serveur n'a pas de certificat HTTPS.");
    const server = await generateKeyPair();
    const serverNonce = randomNonce();
    const id = crypto.randomBytes(16).toString("hex");
    this.request = {
      id, device: label, ip, spki, phoneKey, serverKey: server.publicKey, serverPrivate: server.privateKey, serverNonce,
      phoneNonce: null, code: null, state: "committed", createdAt: this.now(), expiresAt: this.now() + this.requestMs,
    };
    this.audit("wifi-pairing.request", { device: label, ip });
    return { pairingId: id, commitment: await commitment({ serverNonce, spki, phoneKey, serverKey: server.publicKey }), serverKey: server.publicKey, expiresAt: this.request.expiresAt };
  }

  #current(pairingId, ip) {
    this.#expire();
    const request = this.request;
    if (!request || typeof pairingId !== "string" || request.id.length !== pairingId.length || !crypto.timingSafeEqual(Buffer.from(request.id), Buffer.from(pairingId))) return null;
    // The pairing is bound to the address that started it.
    return request.ip === ip ? request : null;
  }

  async reveal({ pairingId, phoneNonce, ip }) {
    const request = this.#current(pairingId, ip);
    if (!request) throw new PairingError(404, "unknown", "Request expired. Start again from the phone.");
    if (request.state !== "committed") { this.audit("wifi-pairing.refused", { ip, reason: "replay" }); throw new PairingError(409, "replay", "Step already completed."); }
    try { fromBase64Url(phoneNonce, { length: NONCE_BYTES }); } catch { throw new PairingError(400, "bad-nonce", "Invalid nonce."); }
    request.phoneNonce = phoneNonce;
    request.code = await comparisonCode({ spki: request.spki, phoneKey: request.phoneKey, serverKey: request.serverKey, phoneNonce, serverNonce: request.serverNonce });
    request.state = "awaiting";
    this.notify({ id: request.id, device: request.device });
    return { serverNonce: request.serverNonce };
  }

  // The first person to answer decides; an approved phone joins their account (the routes only accept a person).
  async decide({ profileId, pairingId, approve }) {
    this.#expire();
    const request = this.request;
    if (!request || request.id !== pairingId || request.state === "deciding") throw new PairingError(404, "unknown", "This request no longer exists.");
    if (request.state !== "awaiting") throw new PairingError(409, "not-ready", "The phone has not displayed its code yet.");
    if (!approve) {
      this.audit("wifi-pairing.denied", { profileId, device: request.device, ip: request.ip });
      this.blocked.set(request.ip, this.now() + REFUSED_BLOCK_MS);
      this.quietUntil = this.now() + REFUSED_QUIET_MS;
      this.request = null;
      this.delivered.set(request.id, { state: "refused", ip: request.ip, until: this.now() + this.requestMs });
      return { state: "refused" };
    }
    // Set before the first await: a second answer from another page finds nothing left to decide.
    request.state = "deciding";
    try {
      const issued = await this.issue(profileId, { device: request.device, ip: request.ip });
      const transcript = await transcriptHash({ pairingId: request.id, spki: request.spki, phoneKey: request.phoneKey, serverKey: request.serverKey, phoneNonce: request.phoneNonce, serverNonce: request.serverNonce });
      const key = await envelopeKey({ privateKey: request.serverPrivate, peerKey: request.phoneKey, transcript });
      const { sessionId = null, ...payload } = issued;
      const envelope = await seal(key, payload);
      this.audit("wifi-pairing.approved", { profileId, device: request.device, ip: request.ip, sessionId });
      this.delivered.set(request.id, { state: "approved", envelope, ip: request.ip, until: this.now() + this.requestMs });
    } catch (error) {
      request.state = "awaiting";
      throw error;
    }
    if (this.request === request) this.request = null;
    return { state: "approved" };
  }

  // The token leaves once, sealed to the phone's ephemeral key; later polls see nothing.
  poll({ pairingId, ip }) {
    this.#expire();
    const done = typeof pairingId === "string" ? this.delivered.get(pairingId) : null;
    if (done && done.ip === ip) {
      this.delivered.delete(pairingId);
      return done.state === "approved" ? { state: "approved", envelope: done.envelope } : { state: "refused" };
    }
    const request = this.#current(pairingId, ip);
    if (!request) return { state: "expired" };
    return { state: "pending", expiresAt: request.expiresAt };
  }
}
