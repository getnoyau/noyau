// SPDX-License-Identifier: AGPL-3.0-only
// Wi-Fi phone pairing: a person opens a 2-minute window from their own settings, a phone on the LAN runs the
// commitment protocol (shared/wifi-pairing-protocol.js), the person compares the code and approves on the computer.
// One window and one request at a time for the whole server, so a phone can never land on another account.
import crypto from "node:crypto";
import { commitment, comparisonCode, envelopeKey, generateKeyPair, importPublicKey, randomNonce, seal, transcriptHash, fromBase64Url, NONCE_BYTES } from "../shared/wifi-pairing-protocol.js";

export const WINDOW_MS = 2 * 60 * 1000;
export const REQUEST_MS = 2 * 60 * 1000;
const LIMIT_WINDOW_MS = 10 * 60 * 1000;
const PER_IP_LIMIT = 5;
const GLOBAL_LIMIT = 20;
const REFUSED_BLOCK_MS = 10 * 60 * 1000;
// A waiting phone asks every 2 s; a minute's budget stays well above that and far below anything useful for scanning.
const READY_LIMIT_PER_MINUTE = 60;
const SEEN_KEYS_MAX = 500;

export class PairingError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const cleanDevice = (value) => String(value || "").replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "Téléphone";
const keyFingerprint = (key) => crypto.createHash("sha256").update(String(key)).digest("hex");

export class WifiPairing {
  constructor({ spki, issue, audit = () => {}, enabled = () => true, now = Date.now, windowMs = WINDOW_MS, requestMs = REQUEST_MS, perIpLimit = PER_IP_LIMIT, globalLimit = GLOBAL_LIMIT } = {}) {
    Object.assign(this, { spki, issue, audit, enabled, now, windowMs, requestMs, perIpLimit, globalLimit });
    this.window = null;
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
      this.audit("wifi-pairing.expired", { profileId: this.request.profileId, device: this.request.device, ip: this.request.ip });
      this.request = null;
      if (this.window && this.window.expiresAt <= at) this.window = null;
    }
    // A pending request keeps its window alive until it is settled or expires itself.
    if (this.window && this.window.expiresAt <= at && !this.request) this.window = null;
    this.attempts = this.attempts.filter((item) => item.at > at - LIMIT_WINDOW_MS);
    for (const [ip, until] of this.blocked) if (until <= at) this.blocked.delete(ip);
    for (const [key, until] of this.seenKeys) if (until <= at) this.seenKeys.delete(key);
    for (const [id, item] of this.delivered) if (item.until <= at) this.delivered.delete(id);
  }

  openWindow({ profileId, sessionId = null }) {
    if (!this.enabled()) throw new PairingError(403, "pairing-disabled", "La connexion d'un téléphone par le Wi-Fi est désactivée par un administrateur.");
    this.#expire();
    if (this.window && this.window.profileId !== profileId) throw new PairingError(409, "window-busy", "Un autre compte connecte déjà un téléphone. Réessaie dans deux minutes.");
    if (this.request && this.request.profileId === profileId) throw new PairingError(409, "request-pending", "Un téléphone attend déjà ta réponse.");
    this.window = { profileId, sessionId, openedAt: this.now(), expiresAt: this.now() + this.windowMs };
    this.audit("wifi-pairing.window-open", { profileId });
    return this.status(profileId);
  }

  closeWindow({ profileId }) {
    this.#expire();
    if (!this.window || this.window.profileId !== profileId) return this.status(profileId);
    if (this.request && this.request.profileId === profileId && this.request.state !== "approved") {
      this.audit("wifi-pairing.denied", { profileId, device: this.request.device, ip: this.request.ip, reason: "window-closed" });
      this.request = null;
    }
    this.window = null;
    this.audit("wifi-pairing.window-closed", { profileId });
    return this.status(profileId);
  }

  // What the owner's settings panel shows; any other profile only learns whether it can open a window.
  status(profileId) {
    this.#expire();
    const own = this.window?.profileId === profileId;
    const request = own && this.request?.profileId === profileId ? this.request : null;
    return {
      enabled: Boolean(this.enabled()),
      busy: Boolean(this.window && !own),
      window: own ? { expiresAt: this.window.expiresAt } : null,
      request: request ? { id: request.id, device: request.device, state: request.state, code: request.state === "awaiting" ? request.code : null, expiresAt: request.expiresAt } : null,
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

  // Waiting phone: is a window open for a new request? Does not spend the start attempts, and never says whose window it is.
  ready({ ip }) {
    this.#expire();
    if (!this.enabled()) throw new PairingError(403, "pairing-disabled", "Connexion par le Wi-Fi désactivée sur ce serveur.");
    const at = this.now();
    const hits = (this.readyHits.get(ip) || []).filter((time) => time > at - 60_000);
    if (hits.length >= READY_LIMIT_PER_MINUTE) throw new PairingError(429, "rate-limited", "Trop de tentatives. Réessaie plus tard.");
    hits.push(at);
    this.readyHits.set(ip, hits);
    if (this.readyHits.size > SEEN_KEYS_MAX) this.readyHits.delete(this.readyHits.keys().next().value);
    return { open: Boolean(this.window && !this.request) };
  }

  async start({ phoneKey, device, ip }) {
    this.#expire();
    const label = cleanDevice(device);
    if (!this.enabled()) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "disabled" }); throw new PairingError(403, "pairing-disabled", "Connexion par le Wi-Fi désactivée sur ce serveur."); }
    const limited = this.#limit(ip);
    if (limited) { this.audit("wifi-pairing.rate-limited", { ip, device: label, scope: limited }); throw new PairingError(429, "rate-limited", "Trop de tentatives. Réessaie plus tard."); }
    if (!this.window) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "no-window" }); throw new PairingError(403, "no-window", "Sur l'ordinateur, ouvre Réglages › Connecter un téléphone, puis réessaie."); }
    if (this.request) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "busy", profileId: this.window.profileId }); throw new PairingError(409, "busy", "Une autre demande est en cours. Réessaie dans deux minutes."); }
    try { await importPublicKey(phoneKey); } catch { this.audit("wifi-pairing.refused", { ip, device: label, reason: "bad-key" }); throw new PairingError(400, "bad-key", "Clé du téléphone invalide."); }
    const seen = keyFingerprint(phoneKey);
    if (this.seenKeys.has(seen)) { this.audit("wifi-pairing.refused", { ip, device: label, reason: "replay" }); throw new PairingError(409, "replay", "Demande déjà utilisée. Recommence depuis le téléphone."); }
    if (this.seenKeys.size >= SEEN_KEYS_MAX) this.seenKeys.delete(this.seenKeys.keys().next().value);
    this.seenKeys.set(seen, this.now() + LIMIT_WINDOW_MS);
    const spki = await this.spki();
    if (!spki) throw new PairingError(503, "no-tls", "Le serveur n'a pas de certificat HTTPS.");
    const server = await generateKeyPair();
    const serverNonce = randomNonce();
    const id = crypto.randomBytes(16).toString("hex");
    this.request = {
      id, profileId: this.window.profileId, device: label, ip, spki, phoneKey, serverKey: server.publicKey, serverPrivate: server.privateKey, serverNonce,
      phoneNonce: null, code: null, state: "committed", createdAt: this.now(), expiresAt: this.now() + this.requestMs,
    };
    this.audit("wifi-pairing.request", { profileId: this.request.profileId, device: label, ip });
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
    if (!request) throw new PairingError(404, "unknown", "Demande expirée. Recommence depuis le téléphone.");
    if (request.state !== "committed") { this.audit("wifi-pairing.refused", { ip, reason: "replay", profileId: request.profileId }); throw new PairingError(409, "replay", "Étape déjà faite."); }
    try { fromBase64Url(phoneNonce, { length: NONCE_BYTES }); } catch { throw new PairingError(400, "bad-nonce", "Nonce invalide."); }
    request.phoneNonce = phoneNonce;
    request.code = await comparisonCode({ spki: request.spki, phoneKey: request.phoneKey, serverKey: request.serverKey, phoneNonce, serverNonce: request.serverNonce });
    request.state = "awaiting";
    return { serverNonce: request.serverNonce };
  }

  // Only the person who opened the window decides, from one of their own sessions.
  async decide({ profileId, pairingId, approve }) {
    this.#expire();
    const request = this.request;
    if (!request || request.id !== pairingId || request.profileId !== profileId) throw new PairingError(404, "unknown", "Cette demande n'existe plus.");
    if (request.state !== "awaiting") throw new PairingError(409, "not-ready", "Le téléphone n'a pas encore affiché son code.");
    if (!approve) {
      this.audit("wifi-pairing.denied", { profileId, device: request.device, ip: request.ip });
      this.blocked.set(request.ip, this.now() + REFUSED_BLOCK_MS);
      request.state = "refused";
      this.delivered.set(request.id, { state: "refused", ip: request.ip, until: this.now() + this.requestMs });
      this.request = null;
      this.window = null;
      return { state: "refused" };
    }
    const issued = await this.issue(profileId, { device: request.device, ip: request.ip });
    const transcript = await transcriptHash({ pairingId: request.id, spki: request.spki, phoneKey: request.phoneKey, serverKey: request.serverKey, phoneNonce: request.phoneNonce, serverNonce: request.serverNonce });
    const key = await envelopeKey({ privateKey: request.serverPrivate, peerKey: request.phoneKey, transcript });
    const { sessionId = null, ...payload } = issued;
    const envelope = await seal(key, payload);
    this.audit("wifi-pairing.approved", { profileId, device: request.device, ip: request.ip, sessionId });
    this.delivered.set(request.id, { state: "approved", envelope, ip: request.ip, until: this.now() + this.requestMs });
    this.request = null;
    this.window = null;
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
