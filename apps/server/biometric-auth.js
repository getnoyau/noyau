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
  async enroll(profileId, { name, platform, password } = {}, { deviceId = null } = {}) {
    if (!["android", "ios"].includes(platform) || typeof password !== "string" || !this.profiles.authenticate(password, profileId, this.secret)) throw Object.assign(new Error("Confirm this account's password to enable biometrics."), { statusCode: 401, publicCode: "WRONG_PASSWORD" });
    const approvedStamp = this.stamp(profileId);
    const write = this.queue.catch(() => {}).then(async () => {
      if (approvedStamp !== this.stamp(profileId)) throw Object.assign(new Error("The password changed during setup. Sign in again."), { statusCode: 401, publicCode: "REVOKED" });
      const id = crypto.randomUUID(); const token = crypto.randomBytes(32).toString("base64url"); const createdAt = this.now(); const expiresAt = createdAt + 30 * 86400000;
      if (this.list(profileId).length >= 10) throw Object.assign(new Error("You can have up to 10 devices. Revoke an old device first."), { statusCode: 409, publicCode: "DEVICE_LIMIT" });
      await this.store.set(id, { profileId, name: String(name || "Application Noyau").slice(0, 80), platform, createdAt, expiresAt, stamp: approvedStamp, hash: digest(token).toString("hex"), ...(deviceId ? { deviceId } : {}) });
      return { id, token, profileId, expiresAt };
    }); this.queue = write; return write;
  }
  authenticate({ id, token } = {}) {
    if (typeof id !== "string" || id.length > 100 || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const device = this.store.get(id); if (!device || !this.active(id, device.profileId)) return null;
    const expected = Buffer.from(device.hash, "hex"); if (expected.length !== 32 || !crypto.timingSafeEqual(expected, digest(token))) return null;
    return { deviceId: id, profileId: device.profileId, knownDeviceId: device.deviceId || null };
  }
  /** The entry of the phone this secret was given to, kept so its next unlock is not a new device. */
  async setKnownDevice(id, deviceId) { const device = this.store.get(id); if (device && device.deviceId !== deviceId) await this.store.set(id, { ...device, deviceId }); }
  deviceIdOf(profileId, id) { const entry = this.store.get(id); return entry?.profileId === profileId ? entry.deviceId || null : null; }
  async revokeFrom(profileId, deviceIds) { for (const [id, device] of Object.entries(this.store.all())) if (device.profileId === profileId && deviceIds.has(device.deviceId)) await this.revoke(profileId, id); }
  async revoke(profileId, id) { const write = this.queue.catch(() => {}).then(async () => { if (this.store.get(id)?.profileId === profileId) await this.store.remove(id); }); this.queue = write; return write; }
}

// openSession records the login in loginSessions so this device can be signed out on its own.
export function biometricSessionRoutes({ service, profiles, secret, throttle, openSession = null }) {
  const router = express.Router();
  router.post("/session", async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store");
      const remote = `biometric:${request.ip || request.socket.remoteAddress || "unknown"}`; const retry = throttle.retryAfter(remote);
      if (retry) return response.status(429).set("Retry-After", String(retry)).json({ error: "Too many attempts. Try again later.", code: "RATE_LIMITED" });
      const identity = service.authenticate(request.body || {});
      if (!identity) { throttle.fail(remote); return response.status(401).json({ error: "Biometric sign-in has expired or been revoked. Sign in again with your password.", code: "REVOKED" }); }
      throttle.clear(remote);
      const session = openSession ? await openSession(request, response, identity.profileId, "biometric", { deviceId: identity.knownDeviceId }) : null;
      if (session?.deviceId) await service.setKnownDevice(identity.deviceId, session.deviceId);
      const token = createSessionToken({ profileId: identity.profileId, biometricDeviceId: identity.deviceId, ...(session ? { issuedAt: session.createdAt, sessionId: session.id } : {}) }, secret);
      response.append("Set-Cookie", `noyau_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; Secure`);
      response.json(withoutWebToken(request, { ok: true, profile: profiles.resolve(identity.profileId), token, expiresAt: session?.expiresAt || Date.now() + SESSION_MAX_AGE_MS }));
    } catch (error) { next(error); }
  });
  return router;
}
