// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { PasskeyService, passkeyManageRoutes, passkeySessionRoutes, PASSKEY_LIMIT } from "../apps/server/passkey-auth.js";
import { createLoginThrottle, createSessionToken, verifySessionToken } from "../apps/server/security.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const RP_ID = "noyau.example";
const ORIGIN = `https://${RP_ID}`;
const SECRET = "unit-test-secret";
const b64 = (buffer) => isoBase64URL.fromBuffer(new Uint8Array(buffer));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest();

// Software authenticator: real P-256 key, real signatures, controllable flags and counter.
function softAuthenticator({ origin = ORIGIN, rpID = RP_ID } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credentialId = crypto.randomBytes(32);
  const state = { counter: 0, uv: true, origin, rpID };
  const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, isoBase64URL.toBuffer(jwk.x)], [-3, isoBase64URL.toBuffer(jwk.y)]]));
  const authData = (attested) => {
    const flags = 0x01 | (state.uv ? 0x04 : 0) | (attested ? 0x40 : 0);
    const counter = Buffer.alloc(4); counter.writeUInt32BE(state.counter);
    const parts = [sha256(state.rpID), Buffer.from([flags]), counter];
    if (attested) { const length = Buffer.alloc(2); length.writeUInt16BE(credentialId.length); parts.push(Buffer.alloc(16), length, credentialId, Buffer.from(cose)); }
    return Buffer.concat(parts);
  };
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: state.origin, crossOrigin: false }));
  return {
    state,
    id: b64(credentialId),
    create(options) {
      const attestationObject = isoCBOR.encode(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authData(true))]]));
      return { id: b64(credentialId), rawId: b64(credentialId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform", response: { clientDataJSON: b64(clientData("webauthn.create", options.challenge)), attestationObject: b64(attestationObject), transports: ["internal"] } };
    },
    get(options) {
      state.counter += 1;
      const data = authData(false); const client = clientData("webauthn.get", options.challenge);
      const signature = crypto.sign("sha256", Buffer.concat([data, sha256(client)]), privateKey);
      return { id: b64(credentialId), rawId: b64(credentialId), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform", response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(signature) } };
    },
  };
}

async function backend(t, { limit = 5 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-passkey-")); onTeardown(t, () => removeTempDir(dir));
  const records = { atlas: { name: "Atlas", passwordHash: "h1", passwordSalt: "s1", passwordUpdatedAt: "2026-11-01" }, orbit: { name: "Orbit", passwordHash: "h2" } };
  const profiles = { get: (id) => records[id], authenticate: (password, id) => (password === "test-password" && records[id] ? { id } : null), resolve: (id) => ({ id, name: records[id]?.name }) };
  let now = Date.now();
  const options = { file: path.join(dir, "passkeys.json"), profiles, secret: SECRET, now: () => now };
  const service = new PasskeyService(options); await service.load();
  const app = express(); app.use(express.json());
  const rp = () => ({ rpID: RP_ID, origin: ORIGIN });
  app.use("/passkey", passkeySessionRoutes({ service, profiles, secret: SECRET, throttle: createLoginThrottle({ limit }), rp }));
  app.use("/passkeys", (request, _response, next) => {
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    const session = verifySessionToken(token, SECRET, undefined, now);
    if (!session) return next(Object.assign(new Error("401"), { statusCode: 401 }));
    request.profile = { id: session.profileId }; request.rawSessionToken = token; next();
  }, passkeyManageRoutes({ service, profiles, secret: SECRET, throttle: createLoginThrottle({ limit }), rp, now: () => now }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1"); onTeardown(t, () => closeServer(server)); await new Promise((resolve) => server.once("listening", resolve));
  const call = async (method, url, body, token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, cookie: response.headers.get("set-cookie"), body: response.status === 204 ? null : await response.json() };
  };
  const passwordSession = (profileId = "atlas") => createSessionToken({ profileId, issuedAt: now }, SECRET);
  const enroll = async (authenticator = softAuthenticator(), { profileId = "atlas", name = "iPhone de test" } = {}) => {
    const token = passwordSession(profileId);
    const start = await call("POST", "/passkeys/options", {}, token); assert.equal(start.status, 200, JSON.stringify(start.body));
    const done = await call("POST", "/passkeys", { challengeId: start.body.challengeId, response: authenticator.create(start.body.options), name }, token);
    return { authenticator, done, token };
  };
  const login = async (authenticator, { profileId } = {}) => {
    const start = await call("POST", "/passkey/options", profileId ? { profileId } : {});
    if (start.status !== 200) return start;
    return call("POST", "/passkey/session", { challengeId: start.body.challengeId, response: authenticator.get(start.body.options) });
  };
  return { service, records, options, call, enroll, login, passwordSession, advance: (ms) => { now += ms; } };
}

test("passkey registration requires user verification options and stores only public data", async (t) => {
  const b = await backend(t);
  const start = await b.call("POST", "/passkeys/options", {}, b.passwordSession());
  assert.equal(start.body.options.rp.id, RP_ID);
  assert.equal(start.body.options.authenticatorSelection.userVerification, "required");
  assert.equal(start.body.options.authenticatorSelection.residentKey, "required");
  const { done } = await b.enroll();
  assert.equal(done.status, 201); assert.equal(done.body.name, "iPhone de test");
  const list = await b.call("GET", "/passkeys", null, b.passwordSession());
  assert.deepEqual(list.body.passkeys.map((key) => key.name), ["iPhone de test"]);
  const stored = JSON.parse(await fs.readFile(b.options.file, "utf8"));
  const [record] = Object.values(stored);
  assert.deepEqual(Object.keys(record).sort(), ["backedUp", "counter", "createdAt", "credentialId", "deviceType", "lastUsedAt", "name", "profileId", "publicKey", "stamp", "transports"]);
  assert.equal((await b.call("GET", "/passkeys", null, b.passwordSession("orbit"))).body.passkeys.length, 0, "isolated per profile");
});

test("passkey login opens a secure HttpOnly SameSite=Strict session bound to the key", async (t) => {
  const b = await backend(t); const { authenticator } = await b.enroll();
  const result = await b.login(authenticator);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.profile.id, "atlas");
  assert.match(result.cookie, /^noyau_session=[^;]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure$/);
  const session = verifySessionToken(result.body.token, SECRET);
  assert.equal(session.profileId, "atlas"); assert.ok(b.service.active(session.passkeyId, "atlas"));
  const scoped = await b.login(authenticator, { profileId: "atlas" });
  assert.equal(scoped.status, 200, "connexion au changement de profil");
  const [key] = b.service.list("atlas"); assert.ok(key.lastUsedAt);
});

test("passkey assertion rejects a replayed or lower signature counter", async (t) => {
  const b = await backend(t); const { authenticator } = await b.enroll();
  assert.equal((await b.login(authenticator)).status, 200);
  assert.equal((await b.login(authenticator)).status, 200);
  authenticator.state.counter = 0;
  const replay = await b.login(authenticator);
  assert.equal(replay.status, 401); assert.match(replay.body.error, /failed/);
});

test("revoked keys, password changes and other profiles cannot log in", async (t) => {
  const b = await backend(t); const { authenticator } = await b.enroll();
  const ok = await b.login(authenticator); const session = verifySessionToken(ok.body.token, SECRET);
  assert.equal((await b.login(authenticator, { profileId: "orbit" })).status, 404, "no key for the other profile");
  const [key] = b.service.list("atlas");
  assert.equal((await b.call("DELETE", `/passkeys/${key.id}`, null, b.passwordSession("orbit"))).status, 204);
  assert.equal(b.service.list("atlas").length, 1, "another profile does not revoke");
  assert.equal((await b.call("DELETE", `/passkeys/${key.id}`, null, b.passwordSession())).status, 204);
  assert.equal(b.service.active(session.passkeyId, "atlas"), false, "the revoked key's session drops");
  const revoked = await b.login(authenticator); assert.equal(revoked.status, 401); assert.match(revoked.body.error, /Unknown or revoked/);
  const second = await b.enroll(softAuthenticator());
  b.records.atlas.passwordUpdatedAt = "changed";
  assert.equal((await b.login(second.authenticator)).status, 401, "password changed");
  assert.equal(b.service.list("atlas").length, 0);
});

test("wrong origin, wrong RP id and missing user verification are refused", async (t) => {
  const b = await backend(t);
  const phishing = softAuthenticator({ origin: "https://noyau.example.evil" });
  assert.equal((await b.enroll(phishing)).done.status, 400);
  const otherRp = softAuthenticator({ rpID: "evil.example" });
  assert.equal((await b.enroll(otherRp)).done.status, 400);
  const noUv = softAuthenticator(); noUv.state.uv = false;
  assert.equal((await b.enroll(noUv)).done.status, 400);
  const { authenticator } = await b.enroll();
  authenticator.state.origin = "https://noyau.example.evil";
  assert.equal((await b.login(authenticator)).status, 401);
  authenticator.state.origin = ORIGIN; authenticator.state.uv = false;
  assert.equal((await b.login(authenticator)).status, 401);
  authenticator.state.uv = true;
  assert.equal((await b.login(authenticator)).status, 200);
});

test("challenges are single use, expire and are bound to their purpose", async (t) => {
  const b = await backend(t); const { authenticator } = await b.enroll();
  const start = await b.call("POST", "/passkey/options", {});
  const response = authenticator.get(start.body.options);
  assert.equal((await b.call("POST", "/passkey/session", { challengeId: start.body.challengeId, response })).status, 200);
  assert.equal((await b.call("POST", "/passkey/session", { challengeId: start.body.challengeId, response })).status, 401, "challenge already used");
  const late = await b.call("POST", "/passkey/options", {});
  b.advance(6 * 60 * 1000);
  assert.equal((await b.call("POST", "/passkey/session", { challengeId: late.body.challengeId, response: authenticator.get(late.body.options) })).status, 401, "challenge expired");
  const register = await b.call("POST", "/passkeys/options", {}, b.passwordSession());
  assert.equal((await b.call("POST", "/passkey/session", { challengeId: register.body.challengeId, response: authenticator.get(register.body.options) })).status, 401, "registration challenge refused at sign-in");
});

test("adding a key needs a recent password login or the password; failures are rate limited", async (t) => {
  const b = await backend(t, { limit: 2 });
  const old = b.passwordSession(); b.advance(20 * 60 * 1000);
  const stale = await b.call("POST", "/passkeys/options", {}, old);
  assert.equal(stale.status, 401); assert.equal(stale.body.passwordRequired, true);
  assert.equal((await b.call("POST", "/passkeys/options", {}, old)).status, 401, "asking for the password does not count as a failure");
  assert.equal((await b.call("POST", "/passkeys/options", { password: "test-password" }, old)).status, 200);
  const viaPasskey = createSessionToken({ profileId: "atlas", passkeyId: crypto.randomUUID() }, SECRET);
  assert.equal((await b.call("POST", "/passkeys/options", {}, viaPasskey)).body.passwordRequired, true, "a passkey session is not enough");
  assert.equal((await b.call("POST", "/passkeys/options", { password: "wrong" }, old)).status, 401);
  assert.equal((await b.call("POST", "/passkeys/options", { password: "wrong" }, old)).status, 401);
  assert.equal((await b.call("POST", "/passkeys/options", { password: "test-password" }, old)).status, 429);
});

test("login failures are rate limited and the key limit is enforced", async (t) => {
  const b = await backend(t, { limit: 2 });
  const stranger = softAuthenticator();
  assert.equal((await b.login(stranger)).status, 401);
  assert.equal((await b.login(stranger)).status, 401);
  const blocked = await b.call("POST", "/passkey/options", {});
  assert.equal(blocked.status, 429); assert.ok(Number(blocked.body && 1));
  const fresh = await backend(t);
  for (let index = 0; index < PASSKEY_LIMIT; index += 1) assert.equal((await fresh.enroll(softAuthenticator(), { name: `Appareil ${index}` })).done.status, 201);
  assert.equal((await fresh.call("POST", "/passkeys/options", {}, fresh.passwordSession())).status, 409);
});

test("session tokens carry the passkey id and reject malformed ones", () => {
  const id = crypto.randomUUID();
  assert.equal(verifySessionToken(createSessionToken({ profileId: "atlas", passkeyId: id }, SECRET), SECRET).passkeyId, id);
  assert.equal(verifySessionToken(createSessionToken({ profileId: "atlas", passkeyId: "../x" }, SECRET), SECRET), null);
});
