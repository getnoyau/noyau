// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import express from "express";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { SessionStore } from "./session-store.js";
import { createSessionToken, SESSION_MAX_AGE_MS, SESSION_MAX_AGE_SECONDS, verifySessionToken } from "./security.js";
import { withoutWebToken } from "./session-exposure.js";
import { httpError as fail } from "./http-error.js";

// WebAuthn passkeys (Face ID, Touch ID, fingerprint, Windows Hello) for the web and the PWA.
// The server only keeps the public key, the counter and metadata; the challenge is single-use, 5 minutes.
export const PASSKEY_LIMIT = 10;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const FRESH_LOGIN_MS = 15 * 60 * 1000;

export class PasskeyService {
  constructor({ file, profiles, secret, rpName = "Noyau", now = () => Date.now() }) {
    this.store = new SessionStore(file);
    Object.assign(this, { profiles, secret, rpName, now });
    this.challenges = new Map();
    this.queue = Promise.resolve();
  }
  async load() { await this.store.load(); }
  // A password change or profile deletion invalidates the keys, as with native biometrics.
  stamp(profileId) {
    const profile = this.profiles.get(profileId); if (!profile) return null;
    return crypto.createHmac("sha256", this.secret).update(JSON.stringify(["passkey", profileId, profile.passwordHash, profile.passwordSalt, profile.passwordUpdatedAt])).digest("hex");
  }
  active(id, profileId) { const key = this.store.get(id); return Boolean(key && key.profileId === profileId && key.stamp === this.stamp(profileId)); }
  entries(profileId) { return Object.entries(this.store.all()).filter(([id, key]) => (!profileId || key.profileId === profileId) && this.active(id, key.profileId)); }
  list(profileId) { return this.entries(profileId).map(([id, { name, createdAt, lastUsedAt, deviceType, backedUp }]) => ({ id, name, createdAt, lastUsedAt: lastUsedAt || null, deviceType, backedUp: Boolean(backedUp) })); }
  hasAny(profileId) { return this.entries(profileId).length > 0; }

  issue(kind, data) {
    const now = this.now();
    for (const [id, item] of this.challenges) if (item.expiresAt <= now) this.challenges.delete(id);
    if (this.challenges.size > 500) this.challenges.delete(this.challenges.keys().next().value);
    const id = crypto.randomUUID(); this.challenges.set(id, { ...data, kind, expiresAt: now + CHALLENGE_TTL_MS }); return id;
  }
  take(id, kind) {
    const item = typeof id === "string" ? this.challenges.get(id) : null; if (item) this.challenges.delete(id);
    if (!item || item.kind !== kind || item.expiresAt <= this.now()) throw fail("Request expired. Try again.", 401);
    return item;
  }

  async registrationOptions(profileId, { rpID }) {
    const profile = this.profiles.get(profileId); if (!profile) throw fail("Unknown profile.", 404);
    if (this.list(profileId).length >= PASSKEY_LIMIT) throw fail("At most ten passkeys; revoke an old key first.", 409);
    const options = await generateRegistrationOptions({
      rpName: this.rpName, rpID, userName: profile.name || profileId, userDisplayName: profile.name || profileId,
      userID: crypto.createHash("sha256").update(`noyau-passkey:${profileId}`).digest().subarray(0, 16),
      attestationType: "none",
      excludeCredentials: this.entries(profileId).map(([, key]) => ({ id: key.credentialId, transports: key.transports })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    return { challengeId: this.issue("register", { challenge: options.challenge, profileId, rpID, stamp: this.stamp(profileId) }), options };
  }

  async register(profileId, { challengeId, response, name } = {}, { origin, deviceId = null }) {
    const pending = this.take(challengeId, "register");
    if (pending.profileId !== profileId) throw fail("Request expired. Try again.", 401);
    let verification;
    try { verification = await verifyRegistrationResponse({ response, expectedChallenge: pending.challenge, expectedOrigin: origin, expectedRPID: pending.rpID, requireUserVerification: true }); }
    catch { throw fail("Passkey verification failed.", 400); }
    if (!verification.verified) throw fail("Passkey verification failed.", 400);
    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    const write = this.queue.catch(() => {}).then(async () => {
      if (pending.stamp !== this.stamp(profileId)) throw fail("Password changed while adding passkey. Sign in again.", 401);
      if (this.list(profileId).length >= PASSKEY_LIMIT) throw fail("At most ten passkeys; revoke an old key first.", 409);
      if (Object.values(this.store.all()).some((key) => key.credentialId === credential.id)) throw fail("This passkey is already registered.", 409);
      const id = crypto.randomUUID(); const createdAt = this.now();
      const record = { profileId, credentialId: credential.id, publicKey: isoBase64URL.fromBuffer(credential.publicKey), counter: credential.counter, transports: credential.transports || response?.response?.transports || [], name: String(name || "Appareil").trim().slice(0, 80) || "Appareil", deviceType: credentialDeviceType, backedUp: Boolean(credentialBackedUp), createdAt, lastUsedAt: null, stamp: pending.stamp, ...(deviceId ? { deviceId } : {}) };
      await this.store.set(id, record);
      return { id, name: record.name, createdAt };
    });
    this.queue = write; return write;
  }

  async authenticationOptions({ profileId = null, rpID }) {
    const allow = profileId ? this.entries(profileId).map(([, key]) => ({ id: key.credentialId, transports: key.transports })) : [];
    if (profileId && !allow.length) throw fail("No passkey for this profile on this server.", 404);
    const options = await generateAuthenticationOptions({ rpID, allowCredentials: allow, userVerification: "required" });
    return { challengeId: this.issue("login", { challenge: options.challenge, profileId, rpID }), options };
  }

  async authenticate({ challengeId, response } = {}, { origin }) {
    const pending = this.take(challengeId, "login");
    const found = this.entries().find(([, key]) => key.credentialId === response?.id);
    if (!found) throw fail("Unknown or revoked passkey.", 401);
    const [id, key] = found;
    if (pending.profileId && key.profileId !== pending.profileId) throw fail("This passkey belongs to another profile.", 401);
    let verification;
    try {
      verification = await verifyAuthenticationResponse({ response, expectedChallenge: pending.challenge, expectedOrigin: origin, expectedRPID: pending.rpID, requireUserVerification: true, credential: { id: key.credentialId, publicKey: isoBase64URL.toBuffer(key.publicKey), counter: key.counter, transports: key.transports } });
    } catch { throw fail("Passkey verification failed.", 401); }
    if (!verification.verified) throw fail("Passkey verification failed.", 401);
    const write = this.queue.catch(() => {}).then(async () => {
      const current = this.store.get(id); if (!current || !this.active(id, current.profileId)) throw fail("Passkey revoked.", 401);
      await this.store.set(id, { ...current, counter: verification.authenticationInfo.newCounter, lastUsedAt: this.now() });
      return { passkeyId: id, profileId: current.profileId };
    });
    this.queue = write; return write;
  }

  deviceIdOf(profileId, id) { const key = this.store.get(id); return key?.profileId === profileId ? key.deviceId || null : null; }
  async revokeFrom(profileId, deviceIds) { for (const [id, key] of Object.entries(this.store.all())) if (key.profileId === profileId && deviceIds.has(key.deviceId)) await this.revoke(profileId, id); }
  async revoke(profileId, id) { const write = this.queue.catch(() => {}).then(async () => { if (this.store.get(id)?.profileId === profileId) await this.store.remove(id); }); this.queue = write; return write; }
}

// RP id = served host name; the expected origin is that of the calling page (same host, same port).
// request.host follows X-Forwarded-Host when the proxy is trusted (tunnel, reverse proxy).
export function relyingParty(request) {
  const host = request.host || request.get("host") || "";
  return { rpID: request.hostname, origin: `${request.protocol}://${host}` };
}

const sessionCookie = (token, secure) => `noyau_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;

// Public routes: challenge then verification; open the same session as native biometrics.
// openSession records the login in loginSessions so this device can be signed out on its own.
export function passkeySessionRoutes({ service, profiles, secret, throttle, rp = relyingParty, secureCookie = () => true, openSession = null }) {
  const router = express.Router();
  const remoteKey = (request) => `passkey:${request.ip || request.socket.remoteAddress || "unknown"}`;
  const limited = (request, response) => {
    const retry = throttle.retryAfter(remoteKey(request));
    if (!retry) return false;
    response.status(429).set("Retry-After", String(retry)).json({ error: "Too many attempts. Try again later." });
    return true;
  };
  router.post("/options", async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (limited(request, response)) return;
    try {
      const profileId = typeof request.body?.profileId === "string" && request.body.profileId ? request.body.profileId : null;
      response.json(await service.authenticationOptions({ profileId, rpID: rp(request).rpID }));
    } catch (error) { next(error); }
  });
  router.post("/session", async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (limited(request, response)) return;
    try {
      const identity = await service.authenticate(request.body || {}, { origin: rp(request).origin });
      throttle.clear(remoteKey(request));
      const session = openSession ? await openSession(request, response, identity.profileId, "passkey") : null;
      const token = createSessionToken({ profileId: identity.profileId, passkeyId: identity.passkeyId, ...(session ? { issuedAt: session.createdAt, sessionId: session.id } : {}) }, secret);
      response.append("Set-Cookie", sessionCookie(token, secureCookie(request)));
      response.json(withoutWebToken(request, { ok: true, profile: profiles.resolve(identity.profileId), token, expiresAt: session?.expiresAt || Date.now() + SESSION_MAX_AGE_MS }));
    } catch (error) {
      if (error.statusCode === 401) throttle.fail(remoteKey(request));
      next(error);
    }
  });
  return router;
}

// Signed-in profile routes: list, add (after a recent password sign-in or confirmed password), revocation.
export function passkeyManageRoutes({ service, profiles, secret, signingSecret = secret, throttle, rp = relyingParty, now = () => Date.now(), deviceOf = async () => null, beforeRemoval = async () => {} }) {
  const router = express.Router();
  const freshPasswordSession = (request) => {
    const session = verifySessionToken(request.rawSessionToken, signingSecret, SESSION_MAX_AGE_MS, now());
    return Boolean(session && session.profileId === request.profile.id && !session.biometricDeviceId && !session.passkeyId && now() - session.issuedAt <= FRESH_LOGIN_MS);
  };
  router.get("/", (request, response) => response.set("Cache-Control", "no-store").json({ passkeys: service.list(request.profile.id) }));
  router.post("/options", async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    const remote = `passkey-add:${request.ip || request.socket.remoteAddress || "unknown"}`;
    const retry = throttle.retryAfter(remote);
    if (retry) return response.status(429).set("Retry-After", String(retry)).json({ error: "Too many attempts. Try again later." });
    if (!freshPasswordSession(request)) {
      const password = request.body?.password;
      if (typeof password !== "string" || !password || !profiles.authenticate(password, request.profile.id, secret)) {
        if (typeof password === "string" && password) throttle.fail(remote);
        return response.status(401).json({ error: "Confirm this profile's password to add a passkey.", passwordRequired: true });
      }
    }
    throttle.clear(remote);
    try { response.json(await service.registrationOptions(request.profile.id, { rpID: rp(request).rpID })); } catch (error) { next(error); }
  });
  router.post("/", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").status(201).json(await service.register(request.profile.id, request.body || {}, { origin: rp(request).origin, deviceId: (await deviceOf(request))?.id || null })); }
    catch (error) { next(error); }
  });
  router.delete("/:id", async (request, response, next) => { try { await beforeRemoval(request, [service.deviceIdOf(request.profile.id, request.params.id)]); await service.revoke(request.profile.id, request.params.id); response.sendStatus(204); } catch (error) { next(error); } });
  return router;
}
