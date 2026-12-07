// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DESKTOP_REDIRECT_URI, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_URL, GoogleConnect } from "./google-connect.js";

const CLIENT_ID = "123456-abc.apps.googleusercontent.com";
const ORIGIN = "https://noyau.example.ts.net";
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString("base64url")}.y`;

// Google's token and revoke endpoints, recorded.
function fakeGoogle(handlers = {}) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    const body = Object.fromEntries(new URLSearchParams(String(options.body || "")));
    calls.push({ url, body });
    const reply = (handlers[url] || (() => ({ status: 404, json: {} })))(body, calls);
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.json };
  };
  return { fetchFn, calls };
}

async function service(t, handlers, now = () => Date.now()) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-google-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const google = fakeGoogle(handlers);
  const connect = await new GoogleConnect({ dir, fetchFn: google.fetchFn, now }).load();
  await connect.saveConfig({ clientId: CLIENT_ID, clientSecret: "client-secret-value", clientType: "web" });
  return { connect, google, dir };
}

const tokenGrant = (overrides = {}) => ({
  [GOOGLE_TOKEN_URL]: (body) => (body.grant_type === "authorization_code"
    ? { status: 200, json: { access_token: "ya29.first", refresh_token: "1//refresh", expires_in: 3600, scope: "openid email https://www.googleapis.com/auth/gmail.readonly", id_token: idToken("anna@example.com") } }
    : { status: 200, json: { access_token: "ya29.refreshed", expires_in: 3600 } }),
  ...overrides,
});

test("the client secret and refresh tokens are sealed at rest, never written in clear", async (t) => {
  const { connect, dir } = await service(t, tokenGrant());
  const start = connect.startConnect("alex", ORIGIN);
  await connect.completeConnect({ profileId: "alex", state: new URL(start.authorizeUrl).searchParams.get("state"), code: "4/code" });
  const stored = await fs.readFile(path.join(dir, "google.json"), "utf8");
  assert.ok(!stored.includes("client-secret-value") && !stored.includes("1//refresh"), "no secret in clear");
  assert.equal((await fs.stat(path.join(dir, "google.json"))).mode & 0o777, 0o600);
  assert.equal(connect.adminConfig(ORIGIN).hasClientSecret, true);
  assert.equal(JSON.stringify(connect.adminConfig(ORIGIN)).includes("client-secret-value"), false);
});

test("connect uses PKCE S256, offline access and read-only scopes by default", async (t) => {
  const { connect, google } = await service(t, tokenGrant());
  const start = connect.startConnect("alex", ORIGIN);
  const url = new URL(start.authorizeUrl);
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("redirect_uri"), `${ORIGIN}/api/google/oauth/callback`);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("access_type"), "offline");
  const scopes = url.searchParams.get("scope").split(" ");
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.readonly"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/drive.readonly"));
  assert.ok(!scopes.some((scope) => /gmail\.compose|calendar\.events$|drive\.file/.test(scope)), "no write scope by default");

  await connect.completeConnect({ profileId: "alex", state: url.searchParams.get("state"), code: "4/code" });
  const exchange = google.calls.find((call) => call.url === GOOGLE_TOKEN_URL);
  const challenge = crypto.createHash("sha256").update(exchange.body.code_verifier).digest("base64url");
  assert.equal(challenge, url.searchParams.get("code_challenge"), "the verifier matches the challenge");
  assert.equal(exchange.body.client_secret, "client-secret-value");
  const status = connect.status("alex");
  assert.equal(status.account.email, "anna@example.com");
  assert.deepEqual(status.account.scopes, ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"]);
});

test("a sign-in state is single-use and bound to the member who started it", async (t) => {
  const { connect } = await service(t, tokenGrant());
  const state = new URL(connect.startConnect("alex", ORIGIN).authorizeUrl).searchParams.get("state");
  await assert.rejects(connect.completeConnect({ profileId: "sam", state, code: "4/code" }), /another session/);
  await connect.completeConnect({ profileId: "alex", state, code: "4/code" });
  await assert.rejects(connect.completeConnect({ profileId: "alex", state, code: "4/code" }), /expired/);
  assert.equal(connect.status("sam").account, null);
});

test("enabling writes asks for consent again with the write scope", async (t) => {
  const { connect } = await service(t, tokenGrant());
  const state = new URL(connect.startConnect("alex", ORIGIN).authorizeUrl).searchParams.get("state");
  await connect.completeConnect({ profileId: "alex", state, code: "4/code" });
  const result = await connect.setConnectors("alex", { gmail: { write: true }, calendar: { enabled: false }, drive: { enabled: false } });
  assert.equal(result.consentNeeded, true);
  assert.deepEqual(connect.missingScopes("alex"), ["https://www.googleapis.com/auth/gmail.compose"]);
  const scopes = new URL(connect.startConnect("alex", ORIGIN).authorizeUrl).searchParams.get("scope").split(" ");
  assert.ok(scopes.includes("https://www.googleapis.com/auth/gmail.compose"));
  assert.ok(!scopes.some((scope) => scope.includes("calendar")), "a turned-off connector asks nothing");
  // Write is only kept for an enabled connector.
  assert.deepEqual((await connect.setConnectors("alex", { drive: { write: true } })).connectors.drive, { enabled: false, write: false });
});

test("access tokens are cached, refreshed near expiry, and a revoked grant asks to reconnect", async (t) => {
  let clock = 1_000_000;
  let revoked = false;
  const { connect, google } = await service(t, tokenGrant({
    [GOOGLE_TOKEN_URL]: (body) => {
      if (body.grant_type === "authorization_code") return { status: 200, json: { access_token: "ya29.first", refresh_token: "1//refresh", expires_in: 3600, scope: "openid email", id_token: idToken("anna@example.com") } };
      if (revoked) return { status: 400, json: { error: "invalid_grant" } };
      assert.equal(body.refresh_token, "1//refresh");
      return { status: 200, json: { access_token: "ya29.refreshed", expires_in: 3600 } };
    },
  }), () => clock);
  const state = new URL(connect.startConnect("alex", ORIGIN).authorizeUrl).searchParams.get("state");
  await connect.completeConnect({ profileId: "alex", state, code: "4/code" });
  assert.equal(await connect.accessToken("alex"), "ya29.first");
  clock += 3600_000;
  assert.equal(await connect.accessToken("alex"), "ya29.refreshed");
  assert.equal(google.calls.filter((call) => call.body.grant_type === "refresh_token").length, 1);
  clock += 3600_000;
  revoked = true;
  await assert.rejects(connect.accessToken("alex"), (error) => error.code === "google_reconnect");
  assert.equal(connect.status("alex").account.needsReconnect, true);
  await assert.rejects(connect.accessToken("sam"), (error) => error.code === "google_not_connected");
});

test("disconnect revokes the refresh token at Google and keeps the preferences", async (t) => {
  const { connect, google } = await service(t, tokenGrant({ [GOOGLE_REVOKE_URL]: () => ({ status: 200, json: {} }) }));
  const state = new URL(connect.startConnect("alex", ORIGIN).authorizeUrl).searchParams.get("state");
  await connect.completeConnect({ profileId: "alex", state, code: "4/code" });
  await connect.setConnectors("alex", { drive: { enabled: false } });
  assert.deepEqual(await connect.disconnect("alex"), { revoked: true });
  assert.equal(google.calls.find((call) => call.url === GOOGLE_REVOKE_URL).body.token, "1//refresh");
  assert.equal(connect.status("alex").account, null);
  assert.equal(connect.status("alex").connectors.drive.enabled, false);
  await assert.rejects(connect.accessToken("alex"), /No Google account/);
});

test("a desktop client finishes from the pasted loopback address", async (t) => {
  const { connect } = await service(t, tokenGrant());
  await connect.saveConfig({ clientType: "desktop" });
  const start = connect.startConnect("alex", ORIGIN);
  assert.equal(start.mode, "paste");
  assert.equal(start.redirectUri, DESKTOP_REDIRECT_URI);
  const state = new URL(start.authorizeUrl).searchParams.get("state");
  await assert.rejects(connect.finishPasted("alex", `https://evil.example/?code=x&state=${state}`), /127\.0\.0\.1/);
  await connect.finishPasted("alex", `${DESKTOP_REDIRECT_URI}?state=${state}&code=4/code&scope=email`);
  assert.equal(connect.status("alex").account.email, "anna@example.com");
});

test("the admin config refuses what is not a Google client id and cannot start unconfigured", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-google-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const connect = await new GoogleConnect({ dir, fetchFn: async () => assert.fail("no call") }).load();
  assert.throws(() => connect.startConnect("alex", ORIGIN), /not set up/);
  await assert.rejects(connect.saveConfig({ clientId: "not-a-client" }), /apps\.googleusercontent\.com/);
  await connect.saveConfig({ clientId: CLIENT_ID });
  assert.equal(connect.configured(), false, "a client secret is required too");
});

test("every member is sent back to the one address registered at Google", async (t) => {
  const { connect } = await service(t, tokenGrant());
  await connect.saveConfig({ redirectOrigin: "https://noyau.example.ts.net/settings" });
  const start = connect.startConnect("sam", "https://10.20.30.40:4242");
  assert.equal(start.redirectUri, "https://noyau.example.ts.net/api/google/oauth/callback");
  assert.equal(connect.adminConfig("https://10.20.30.40:4242").webRedirectUri, "https://noyau.example.ts.net/api/google/oauth/callback");
  await assert.rejects(connect.saveConfig({ redirectOrigin: "http://noyau.lan" }), /https/);
});
