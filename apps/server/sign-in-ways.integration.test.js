// SPDX-License-Identifier: AGPL-3.0-only
// The ways in that need more setup: passkey, sign-up, the probe of `noyau expose check`, and the time each answer takes.
import assert from "node:assert/strict";
import test from "node:test";
import { createProbeKey, PROBE_KEY_HEADER } from "./probe-key.js";
import { softAuthenticator } from "./test-support/soft-authenticator.js";
import { NET, options, PASSWORD, setup } from "./test-support/sign-in.js";

test("a verified passkey opens a session from the Internet, an unverified one does not", options, async (t) => {
  const { call, signIn, port } = await setup(t);
  const host = `localhost:${port}`;
  const home = (await signIn({})).data.token;
  const key = softAuthenticator({ origin: `https://${host}`, rpID: "localhost" });
  const start = await call("POST", "/api/auth/passkeys/options", { from: { host }, token: home, json: {} });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const added = await call("POST", "/api/auth/passkeys", { from: { host }, token: home, json: { challengeId: start.data.challengeId, response: key.create(start.data.options), name: "Phone" } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const open = async () => {
    const asked = await call("POST", "/api/auth/passkey/options", { from: { ...NET, host }, json: {} });
    return call("POST", "/api/auth/passkey/session", { from: { ...NET, host }, json: { challengeId: asked.data.challengeId, response: key.get(asked.data.options) } });
  };
  const opened = await open();
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  assert.equal((await call("GET", "/api/profiles", { from: NET, token: opened.data.token })).status, 200);
  key.state.uv = false;
  assert.equal((await open()).status, 401, "a passkey without a fingerprint, face or PIN");
});

test("sign-up from the Internet: the first device enters, the second waits", options, async (t) => {
  const { alex, call, signIn } = await setup(t);
  const json = { name: "Robin", email: "robin@example.com", password: PASSWORD };
  assert.equal((await call("POST", "/api/auth/signup", { from: NET, json })).status, 403, "closed by default");
  const set = await alex("PUT", "/api/admin/settings", { json: { signup: "open" } });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  assert.equal((await call("POST", "/api/auth/signup", { from: NET, json })).status, 201);
  assert.equal((await signIn(NET, { identifier: "robin@example.com" })).status, 202);
});

test("only the probe key made by this computer names the instance from outside", options, async (t) => {
  const { call, master } = await setup(t);
  const probe = async (key) => (await call("GET", "/api/exposure/probe", { from: { ...NET, ...(key ? { [PROBE_KEY_HEADER]: key } : {}) } })).data;
  assert.ok((await probe(createProbeKey(master))).instance);
  for (const key of ["", "1.x", createProbeKey("another-key"), createProbeKey(master, Date.now() - 10 * 60_000)]) assert.deepEqual(await probe(key), { ok: true });
});
