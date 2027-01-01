// SPDX-License-Identifier: AGPL-3.0-only
// Phone pairing: a phone on the private network runs the commitment protocol
// (packages/shared/wifi-pairing-protocol.js), every signed-in Noyau page shows its name, and the person who types the
// last three digits of the phone's code signs it in to their own account. One request at a time.
// Once the server has revealed its nonce, any end without that approval pauses new requests for the whole server:
// otherwise a machine in the middle could read the code, give up and start again until the digits match.
import crypto from "node:crypto";
import { commitment, comparisonCode, envelopeKey, generateKeyPair, importPublicKey, randomNonce, seal, transcriptHash, fromBase64Url, NONCE_BYTES } from "../../packages/shared/wifi-pairing-protocol.js";

const REQUEST_MS = 2 * 60 * 1000;
const LIMIT_WINDOW_MS = 10 * 60 * 1000;
const PER_IP_LIMIT = 5;
const GLOBAL_LIMIT = 20;
// An address refused with "Not my phone" stays out, pause lifted or not.
const REFUSED_BLOCK_MS = 10 * 60 * 1000;
// A phone reveals right after start: a request that does not is dropped before it blocks anyone.
const REVEAL_MS = 10 * 1000;
// 10 min, then twice as long at each repeat, up to an hour. An approval starts again from 10.
const PAUSE_MS = 10 * 60 * 1000;
const PAUSE_MAX_MS = 60 * 60 * 1000;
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
    this.pausedUntil = 0;
    this.pauses = 0;
    this.request = null;
    this.attempts = [];
    this.blocked = new Map();
    this.seenKeys = new Map();
    this.delivered = new Map();
    this.readyHits = new Map();
  }

  // `from`: when the request really ended, which may be before the call that notices it.
  #pause(reason, from = this.now()) {
    this.pauses += 1;
    const length = Math.min(PAUSE_MS * 2 ** (this.pauses - 1), PAUSE_MAX_MS);
    this.pausedUntil = from + length;
    this.audit("wifi-pairing.paused", { reason, minutes: length / 60_000 });
  }

  #expire() {
    const at = this.now();
    const request = this.request;
    if (request && request.state !== "deciding") {
      if (!this.enabled()) this.request = null;
      else if (request.expiresAt <= at) {
        // A phone that never revealed: which of our addresses and ports its start reached is the lead to follow.
        this.audit("wifi-pairing.expired", { device: request.device, ip: request.ip, ...(request.state === "committed" ? { stage: "no-reveal", localAddress: request.local.address, port: request.local.port } : {}) });
        this.request = null;
        if (request.state === "awaiting") this.#pause("expired", request.expiresAt);
      }
    }
    this.attempts = this.attempts.filter((item) => item.at > at - LIMIT_WINDOW_MS);
    for (const [ip, until] of this.blocked) if (until <= at) this.blocked.delete(ip);
    for (const [key, until] of this.seenKeys) if (until <= at) this.seenKeys.delete(key);
    for (const [id, item] of this.delivered) if (item.until <= at) this.delivered.delete(id);
  }

  // What every signed-in page shows: the request waiting for an answer, if any. Never its code.
  status() {
    this.#expire();
    const request = this.request;
    return {
      enabled: Boolean(this.enabled()),
      paused: this.pausedUntil > this.now(),
      request: request?.state === "awaiting" ? { id: request.id, device: request.device, expiresAt: request.expiresAt } : null,
    };
  }

  // A person opened "Connect a phone": they are expecting one.
  resume({ profileId }) {
    this.#expire();
    if (this.pausedUntil <= this.now()) return { paused: false };
    this.pausedUntil = 0;
    this.audit("wifi-pairing.resumed", { profileId });
    return { paused: false };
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
    const paused = this.pausedUntil > at;
    return { open: !this.request && !paused, paused };
  }

  // Only one request may hold the slot, and nothing replaces it, the same address included.
  #free(ip, device) {
    if (this.request) { this.audit("wifi-pairing.refused", { ip, device, reason: "busy" }); throw new PairingError(409, "busy", "Another request is in progress. Try again in two minutes."); }
  }

  // version: phones before 2 do not know "paused"; "no-window" makes them say to open "Connect a phone" and wait.
  #notPaused(ip, device, version) {
    if (this.pausedUntil <= this.now()) return;
    this.audit("wifi-pairing.refused", { ip, device, reason: "paused" });
    throw new PairingError(403, Number(version) >= 2 ? "paused" : "no-window", "New requests are paused. Wait, or open Connect a phone in Noyau.");
  }

  async start({ phoneKey, device, ip, version = 1, local = {} }) {
    this.#expire();
    const label = cleanDevice(device);
    if (!this.enabled()) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "disabled" }); throw new PairingError(403, "pairing-disabled", "Wi-Fi pairing is disabled on this server."); }
    this.#notPaused(ip, label, version);
    const limited = this.#limit(ip);
    if (limited) { this.audit("wifi-pairing.rate-limited", { ip, device: label, scope: limited }); throw new PairingError(429, "rate-limited", "Too many attempts. Try again later."); }
    this.#free(ip, label);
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
    const commit = await commitment({ serverNonce, spki, phoneKey, serverKey: server.publicKey });
    // Checked again after the awaits: two starts at once must not overwrite each other, nor slip past a pause.
    this.#expire();
    this.#notPaused(ip, label, version);
    this.#free(ip, label);
    this.request = {
      id, device: label, ip, local, spki, phoneKey, serverKey: server.publicKey, serverPrivate: server.privateKey, serverNonce,
      phoneNonce: null, code: null, state: "committed", createdAt: this.now(), expiresAt: this.now() + REVEAL_MS,
    };
    this.audit("wifi-pairing.request", { device: label, ip });
    return { pairingId: id, commitment: commit, serverKey: server.publicKey, expiresAt: this.now() + this.requestMs };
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
    request.state = "revealing";
    request.phoneNonce = phoneNonce;
    request.code = await comparisonCode({ spki: request.spki, phoneKey: request.phoneKey, serverKey: request.serverKey, phoneNonce, serverNonce: request.serverNonce });
    // Cancelled or expired meanwhile: the server nonce is not given out.
    if (this.request !== request) throw new PairingError(404, "unknown", "Request expired. Start again from the phone.");
    request.state = "awaiting";
    request.expiresAt = this.now() + this.requestMs;
    this.notify({ id: request.id, device: request.device });
    return { serverNonce: request.serverNonce };
  }

  // The phone gives up, so that its retry is not blocked. Free before the reveal; a pause after it.
  cancel({ pairingId, ip }) {
    const request = this.#current(pairingId, ip);
    if (!request || request.state === "deciding") return { paused: this.pausedUntil > this.now() };
    this.audit("wifi-pairing.cancelled", { device: request.device, ip });
    this.request = null;
    if (request.state === "awaiting") this.#pause("cancelled");
    return { paused: this.pausedUntil > this.now() };
  }

  // The first person to answer decides; an approved phone joins their account (the routes only accept a person).
  // approve needs the last three digits read on the phone: one try.
  async decide({ profileId, pairingId, approve, digits, approver = {} }) {
    this.#expire();
    const request = this.request;
    if (!request || request.id !== pairingId || request.state === "deciding") throw new PairingError(404, "unknown", "This request no longer exists.");
    if (request.state !== "awaiting") throw new PairingError(409, "not-ready", "The phone has not displayed its code yet.");
    // An old page without the digit field answers nothing: the request stays.
    if (approve && !/^\d{3}$/.test(String(digits ?? ""))) throw new PairingError(400, "digits-required", "Reload Noyau, then type the last 3 digits shown on the phone.");
    const who = { profileId, device: request.device, ip: request.ip, approverSession: approver.session || null, approverAddress: approver.address || null };
    if (!approve || String(digits) !== request.code.slice(-3)) {
      const reason = approve ? "wrong-digits" : "not-my-phone";
      this.audit("wifi-pairing.denied", { ...who, reason });
      if (!approve) this.blocked.set(request.ip, this.now() + REFUSED_BLOCK_MS);
      this.request = null;
      this.delivered.set(request.id, { state: "refused", ip: request.ip, until: this.now() + this.requestMs });
      this.#pause(reason);
      return { state: "refused", reason };
    }
    // Set before the first await: a second answer from another page finds nothing left to decide.
    request.state = "deciding";
    try {
      const issued = await this.issue(profileId, { device: request.device, ip: request.ip, approvedBy: approver.device || null });
      const transcript = await transcriptHash({ pairingId: request.id, spki: request.spki, phoneKey: request.phoneKey, serverKey: request.serverKey, phoneNonce: request.phoneNonce, serverNonce: request.serverNonce });
      const key = await envelopeKey({ privateKey: request.serverPrivate, peerKey: request.phoneKey, transcript });
      const { sessionId = null, ...payload } = issued;
      const envelope = await seal(key, payload);
      this.audit("wifi-pairing.approved", { ...who, sessionId });
      this.delivered.set(request.id, { state: "approved", envelope, ip: request.ip, until: this.now() + this.requestMs });
    } catch (error) {
      request.state = "awaiting";
      throw error;
    }
    this.pauses = 0;
    this.pausedUntil = 0;
    if (this.request === request) this.request = null;
    return { state: "approved" };
  }

  // The answer stays until the request expires, so a lost reply can be asked again. The token is sealed to the phone's
  // ephemeral key and only sent to the address that started the pairing.
  poll({ pairingId, ip }) {
    this.#expire();
    const done = typeof pairingId === "string" ? this.delivered.get(pairingId) : null;
    if (done && done.ip === ip) {
      return done.state === "approved" ? { state: "approved", envelope: done.envelope } : { state: "refused" };
    }
    const request = this.#current(pairingId, ip);
    if (!request) return { state: "expired" };
    return { state: "pending", expiresAt: request.expiresAt };
  }
}
