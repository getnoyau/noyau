// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import express from "express";
import { SessionStore } from "./session-store.js";
import { createSessionToken, SESSION_MAX_AGE_MS, SESSION_MAX_AGE_SECONDS } from "./security.js";
import { withoutWebToken } from "./session-exposure.js";

const digest = (value) => crypto.createHash("sha256").update(value).digest();
export class BiometricAuthService {
  constructor({ file, profiles, secret, now = () => Date.now() }) { this.store = new SessionStore(file); Object.assign(this, { profiles, secret, now }); this.queue = Promise.resolve(); }
  async load() { await this.store.load(); }
  stamp(profileId) {
    const profile = this.profiles.get(profileId); if (!profile) return null;
    return crypto.createHmac("sha256", this.secret).update(JSON.stringify([profileId, profile.passwordHash, profile.passwordSalt, profile.passwordUpdatedAt])).digest("hex");
  }
  active(id, profileId) { const device = this.store.get(id); return Boolean(device && device.profileId === profileId && device.expiresAt > this.now() && device.stamp === this.stamp(profileId)); }
  list(profileId) { return Object.entries(this.store.all()).filter(([id, device]) => device.profileId === profileId && this.active(id, profileId)).map(([id, { name, platform, createdAt, expiresAt }]) => ({ id, name, platform, createdAt, expiresAt })); }
  async enroll(profileId, { name, platform, password } = {}) {
    if (!["android", "ios"].includes(platform) || typeof password !== "string" || !this.profiles.authenticate(password, profileId, this.secret)) throw Object.assign(new Error("Confirme le mot de passe de ce compte pour activer la biométrie."), { statusCode: 401, publicCode: "WRONG_PASSWORD" });
    const approvedStamp = this.stamp(profileId);
    const write = this.queue.catch(() => {}).then(async () => {
      if (approvedStamp !== this.stamp(profileId)) throw Object.assign(new Error("Mot de passe modifié pendant l’association. Reconnecte-toi."), { statusCode: 401, publicCode: "REVOKED" });
      const id = crypto.randomUUID(); const token = crypto.randomBytes(32).toString("base64url"); const createdAt = this.now(); const expiresAt = createdAt + 30 * 86400000;
      if (this.list(profileId).length >= 10) throw Object.assign(new Error("Dix appareils maximum ; révoque un ancien appareil."), { statusCode: 409, publicCode: "DEVICE_LIMIT" });
      await this.store.set(id, { profileId, name: String(name || "Application Noyau").slice(0, 80), platform, createdAt, expiresAt, stamp: approvedStamp, hash: digest(token).toString("hex") });
      return { id, token, profileId, expiresAt };
    }); this.queue = write; return write;
  }
  authenticate({ id, token } = {}) {
    if (typeof id !== "string" || id.length > 100 || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const device = this.store.get(id); if (!device || !this.active(id, device.profileId)) return null;
    const expected = Buffer.from(device.hash, "hex"); if (expected.length !== 32 || !crypto.timingSafeEqual(expected, digest(token))) return null;
    return { deviceId: id, profileId: device.profileId };
  }
  async revoke(profileId, id) { const write = this.queue.catch(() => {}).then(async () => { if (this.store.get(id)?.profileId === profileId) await this.store.remove(id); }); this.queue = write; return write; }
}

// openSession records the login in loginSessions so this device can be signed out on its own.
export function biometricSessionRoutes({ service, profiles, secret, throttle, openSession = null }) {
  const router = express.Router();
  router.post("/session", async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store");
      const remote = `biometric:${request.ip || request.socket.remoteAddress || "unknown"}`; const retry = throttle.retryAfter(remote);
      if (retry) return response.status(429).set("Retry-After", String(retry)).json({ error: "Trop de tentatives. Réessaie plus tard.", code: "RATE_LIMITED" });
      const identity = service.authenticate(request.body || {});
      if (!identity) { throttle.fail(remote); return response.status(401).json({ error: "Connexion biométrique expirée ou révoquée. Reconnecte-toi avec ton mot de passe.", code: "REVOKED" }); }
      throttle.clear(remote);
      const session = openSession ? await openSession(request, identity.profileId, "biometric") : null;
      const token = createSessionToken({ profileId: identity.profileId, biometricDeviceId: identity.deviceId, ...(session ? { issuedAt: session.createdAt, sessionId: session.id } : {}) }, secret);
      response.set("Set-Cookie", `noyau_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; Secure`);
      response.json(withoutWebToken(request, { ok: true, profile: profiles.resolve(identity.profileId), token, expiresAt: session?.expiresAt || Date.now() + SESSION_MAX_AGE_MS }));
    } catch (error) { next(error); }
  });
  return router;
}
