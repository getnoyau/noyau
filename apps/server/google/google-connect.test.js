// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GOOGLE_TOKEN_URL, GoogleConnect } from "./google-connect.js";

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

test("a sign-in state is single-use and bound to the member who started it", async (t) => {
  const { connect } = await service(t, tokenGrant());
  const state = new URL(connect.startConnect("alex", ORIGIN).authorizeUrl).searchParams.get("state");
  await assert.rejects(connect.completeConnect({ profileId: "sam", state, code: "4/code" }), /another session/);
  await connect.completeConnect({ profileId: "alex", state, code: "4/code" });
  await assert.rejects(connect.completeConnect({ profileId: "alex", state, code: "4/code" }), /expired/);
  assert.equal(connect.status("sam").account, null);
});
