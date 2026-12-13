// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import http from "node:http";
import express from "express";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SessionStore } from "./session-store.js";
import { ProfileService } from "./profile-service.js";
import { OidcAuthService, oidcPublicRoutes } from "./oidc-auth.js";

function signJwt({ header, payload, privateKey, alg = "RS256" }) {
  const h = Buffer.from(JSON.stringify({ ...header, alg })).toString("base64url");
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const input = `${h}.${p}`;
  const sig = alg === "ES256"
    ? crypto.sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" })
    : crypto.sign("sha256", Buffer.from(input), privateKey);
  return `${input}.${sig.toString("base64url")}`;
}

async function setupEnv(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-oidc-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SessionStore(path.join(dir, "profiles.json"));
  await store.load();
  const profiles = new ProfileService({ store, dataDir: dir, primaryTodoFile: path.join(dir, "todo.md") });
  await profiles.initialize();
  return { dir, profiles };
}

function makeMockIdp({ issuer = "https://sso.example.com", alg = "RS256" } = {}) {
  const pair = alg === "ES256"
    ? crypto.generateKeyPairSync("ec", { namedCurve: "P-256" })
    : crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...pair.publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg };
  let nextClaims = {};
  let lastTokenBody = null;

  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    if (target === `${issuer}/.well-known/openid-configuration`) {
      return new Response(JSON.stringify({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        userinfo_endpoint: `${issuer}/userinfo`,
      }), { status: 200 });
    }
    if (target === `${issuer}/jwks`) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    if (target === `${issuer}/token`) {
      lastTokenBody = new URLSearchParams(String(options.body || ""));
      const idToken = signJwt({ header: { typ: "JWT", kid: "k1" }, payload: nextClaims, privateKey: pair.privateKey, alg });
      return new Response(JSON.stringify({ access_token: "at-1", id_token: idToken, token_type: "Bearer" }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  };

  return {
    issuer,
    fetchImpl,
    setClaims: (claims) => { nextClaims = claims; },
    getLastTokenBody: () => lastTokenBody,
    privateKey: pair.privateKey,
  };
}

test("OIDC SSO: discovery, PKCE S256 login, email match and sub linking (RS256)", async (t) => {
  const { dir, profiles } = await setupEnv(t);
  const member = await profiles.create({ name: "Clara", email: "clara@example.com", password: null, role: "user" });
  const idp = makeMockIdp({ alg: "RS256" });
  const service = new OidcAuthService({ dir: path.join(dir, "oidc"), profiles, fetchImpl: idp.fetchImpl });
  await service.load();

  const saved = await service.saveConfig({
    enabled: true,
    providerName: "Authentik",
    issuer: idp.issuer,
    clientId: "noyau-client",
    clientSecret: "super-secret-value",
    provisioning: "existing",
  });
  assert.equal(saved.enabled, true);
  assert.equal(saved.hasClientSecret, true);
  assert.equal("clientSecret" in saved, false);

  const testResult = await service.testConnection();
  assert.equal(testResult.ok, true);
  assert.equal(testResult.jwksKeys, 1);

  const { authorizeUrl, state } = await service.beginLogin({ origin: "https://noyau.local" });
  const parsed = new URL(authorizeUrl);
  assert.equal(parsed.searchParams.get("code_challenge_method"), "S256");
  assert.equal(parsed.searchParams.get("client_id"), "noyau-client");
  const nonce = parsed.searchParams.get("nonce");

  idp.setClaims({
    iss: idp.issuer,
    aud: "noyau-client",
    sub: "auth-sub-42",
    email: "clara@example.com",
    email_verified: true,
    name: "Clara",
    nonce,
    exp: Math.floor(Date.now() / 1000) + 300,
  });

  const result = await service.completeLogin({ code: "code-123", state });
  assert.equal(result.profileId, member.id);
  assert.equal(idp.getLastTokenBody().get("client_secret"), "super-secret-value");
  assert.ok(idp.getLastTokenBody().get("code_verifier"));

  // Replaying the same state must fail (single-use).
  await assert.rejects(() => service.completeLogin({ code: "code-123", state }), { code: "state-expired" });
});

test("OIDC SSO: rejects bad nonce, bad signature, and unallowed domain on auto-provisioning", async (t) => {
  const { dir, profiles } = await setupEnv(t);
  const idp = makeMockIdp({ alg: "ES256" });
  const service = new OidcAuthService({ dir: path.join(dir, "oidc"), profiles, fetchImpl: idp.fetchImpl });
  await service.load();

  await service.saveConfig({
    enabled: true,
    providerName: "Okta",
    issuer: idp.issuer,
    clientId: "noyau-es",
    provisioning: "auto",
    allowedDomains: ["example.com"],
  });

  // Wrong nonce
  const first = await service.beginLogin({ origin: "https://noyau.local" });
  idp.setClaims({
    iss: idp.issuer,
    aud: "noyau-es",
    sub: "sub-1",
    email: "sam@example.com",
    email_verified: true,
    nonce: "wrong-nonce",
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  await assert.rejects(() => service.completeLogin({ code: "c1", state: first.state }), { code: "nonce-mismatch" });

  // Disallowed domain
  const second = await service.beginLogin({ origin: "https://noyau.local" });
  const secondNonce = new URL(second.authorizeUrl).searchParams.get("nonce");
  idp.setClaims({
    iss: idp.issuer,
    aud: "noyau-es",
    sub: "sub-2",
    email: "outsider@other.example",
    email_verified: true,
    nonce: secondNonce,
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  await assert.rejects(() => service.completeLogin({ code: "c2", state: second.state }), { code: "domain-denied" });

  // Allowed domain auto-provisions safely with grants disabled
  const third = await service.beginLogin({ origin: "https://noyau.local" });
  const thirdNonce = new URL(third.authorizeUrl).searchParams.get("nonce");
  idp.setClaims({
    iss: idp.issuer,
    aud: "noyau-es",
    sub: "sub-3",
    email: "newdev@example.com",
    email_verified: true,
    name: "New Dev",
    nonce: thirdNonce,
    exp: Math.floor(Date.now() / 1000) + 300,
  });
  const ok = await service.completeLogin({ code: "c3", state: third.state });
  assert.equal(ok.profile.email, "newdev@example.com");
  assert.equal(profiles.can(ok.profileId, "agents"), false);

  await service.removeProfileLinks(ok.profileId);
  assert.equal(Object.keys(service.linksStore.all()).length, 0);
});

test("OIDC SSO: an address the provider does not confirm never opens or creates an account", async (t) => {
  const { dir, profiles } = await setupEnv(t);
  const member = await profiles.create({ name: "Clara", email: "clara@example.com", role: "user" });
  await profiles.create({ name: "Lead", email: "lead@example.com", role: "admin" });
  const idp = makeMockIdp();
  const service = new OidcAuthService({ dir: path.join(dir, "oidc"), profiles, fetchImpl: idp.fetchImpl });
  await service.load();
  await service.saveConfig({ enabled: true, providerName: "Example", issuer: idp.issuer, clientId: "noyau", provisioning: "existing", allowedDomains: ["example.com"] });
  const attempt = async (claims) => {
    const { authorizeUrl, state } = await service.beginLogin({ origin: "https://noyau.local" });
    idp.setClaims({ iss: idp.issuer, aud: "noyau", nonce: new URL(authorizeUrl).searchParams.get("nonce"), exp: Math.floor(Date.now() / 1000) + 300, ...claims });
    return service.completeLogin({ code: "c", state });
  };
  for (const email_verified of [false, "false"]) await assert.rejects(attempt({ sub: "s1", email: "clara@example.com", email_verified }), { code: "no-account" });
  await assert.rejects(attempt({ sub: "s2", email: "lead@example.com" }), { code: "email-unverified" });
  assert.equal((await attempt({ sub: "s3", email: "clara@example.com" })).profileId, member.id, "a provider silent on the subject still matches a member");
  await service.saveConfig({ provisioning: "auto" });
  await assert.rejects(attempt({ sub: "s4", email: "new@example.com", email_verified: false }), { code: "domain-denied" });
});

test("OIDC SSO: the callback only answers the browser that started the sign-in", async (t) => {
  const { dir, profiles } = await setupEnv(t);
  await profiles.create({ name: "Clara", email: "clara@example.com", role: "user" });
  const idp = makeMockIdp();
  const service = new OidcAuthService({ dir: path.join(dir, "oidc"), profiles, fetchImpl: idp.fetchImpl });
  await service.load();
  await service.saveConfig({ enabled: true, providerName: "Example", issuer: idp.issuer, clientId: "noyau" });
  const app = express();
  app.use("/api/auth/oidc", oidcPublicRoutes({ service, secret: "test-secret", throttle: null, originOf: () => "https://noyau.local" }));
  const server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const get = (url, cookie) => fetch(`http://127.0.0.1:${server.address().port}/api/auth/oidc${url}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
  const start = async () => {
    const answer = await get("/start");
    const url = new URL(answer.headers.get("location"));
    idp.setClaims({ iss: idp.issuer, aud: "noyau", sub: "s", email: "clara@example.com", email_verified: true, nonce: url.searchParams.get("nonce"), exp: Math.floor(Date.now() / 1000) + 300 });
    return { state: url.searchParams.get("state"), cookie: answer.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ") };
  };
  const session = (answer) => answer.headers.getSetCookie().some((line) => line.startsWith("noyau_session="));
  const first = await start();
  const elsewhere = await get(`/callback?code=c&state=${first.state}`);
  assert.equal(session(elsewhere), false);
  assert.match(elsewhere.headers.get("location"), /oidc_error/);
  const own = await start();
  const back = await get(`/callback?code=c&state=${own.state}`, own.cookie);
  assert.equal(session(back), true, back.headers.get("location"));
});
