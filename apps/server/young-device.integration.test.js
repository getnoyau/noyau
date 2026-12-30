// SPDX-License-Identifier: AGPL-3.0-only
// A device let in a moment ago must not be able to throw out the older ones.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { softAuthenticator } from "./test-support/soft-authenticator.js";
import { NET, options, PASSWORD, pause, setup } from "./test-support/sign-in.js";

test("a new device cannot throw out the older ones", options, async (t) => {
  const context = await setup(t);
  const { sam, call, signIn, poll, waitingFor, answer, data, port, master } = context;
  const tablet = (await signIn({})).data.token;
  const waiting = await signIn(NET);
  const [entry] = await waitingFor(sam);
  assert.equal((await answer(sam, entry.id, true)).status, 200);
  const { token } = (await poll(waiting)).data;
  const asNew = (method, url, json) => call(method, url, { from: NET, token, ...(json ? { json } : {}) });
  const sessions = (await asNew("GET", "/api/auth/sessions")).data.sessions;
  const own = sessions.find((session) => session.current);
  const allSessions = JSON.parse(await fs.readFile(path.join(data, "login-sessions.json"), "utf8"));
  const devices = JSON.parse(await fs.readFile(path.join(data, "known-devices.json"), "utf8"));
  const approver = devices[own.deviceId].approvedBy;
  assert.ok(approver);
  const older = sessions.find((session) => session.deviceId !== own.deviceId && session.deviceId !== approver);
  const allowing = sessions.find((session) => session.deviceId === approver);
  assert.ok(older && allowing && allSessions[older.id]);
  const stays = async (what) => { assert.equal((await sam("GET", "/api/profiles")).status, 200, `${what}: the device that allowed it`); assert.equal((await call("GET", "/api/profiles", { token: tablet })).status, 200, `${what}: the other one`); };

  // The device that allowed it: never, even with the password.
  for (const [method, url, extra = {}] of [["POST", `/api/auth/devices/${approver}/not-me`], ["DELETE", `/api/auth/sessions/${allowing.id}`], ["POST", "/api/auth/sessions/sign-out-others"], ["PATCH", "/api/profiles/sam", { currentPassword: PASSWORD, password: "nouveau-secret-42" }], ["POST", "/api/profiles/sam/password", { currentPassword: PASSWORD, password: "nouveau-secret-42" }]]) {
    const refused = await asNew(method, url, { password: PASSWORD, ...extra });
    assert.deepEqual([refused.status, refused.data.code], [403, "device-too-new"], `${method} ${url} ${JSON.stringify(refused.data)}`);
  }
  await stays("refused");

  // Any other older device: only with a password or a passkey that is not its own.
  for (const [method, url] of [["POST", `/api/auth/devices/${older.deviceId}/not-me`], ["DELETE", `/api/auth/sessions/${older.id}`]]) {
    const asked = await asNew(method, url);
    assert.deepEqual([asked.status, asked.data.code], [401, "confirm-identity"], url);
    assert.equal((await asNew(method, url, { password: "wrong" })).status, 401);
  }
  const host = `localhost:${port}`; const from = { ...NET, host };
  const key = softAuthenticator({ origin: `https://${host}`, rpID: "localhost" });
  const start = await call("POST", "/api/auth/passkeys/options", { from, token, json: { password: PASSWORD } });
  assert.equal((await call("POST", "/api/auth/passkeys", { from, token, json: { challengeId: start.data.challengeId, response: key.create(start.data.options), name: "New" } })).status, 201);
  const proof = await call("POST", "/api/auth/devices/confirm/options", { from, token, json: {} });
  assert.equal(proof.status, 200, JSON.stringify(proof.data));
  assert.equal((await call("POST", `/api/auth/devices/${older.deviceId}/not-me`, { from, token, json: { passkey: { challengeId: proof.data.challengeId, response: key.get(proof.data.options) } } })).status, 401, "a passkey it made itself proves nothing");
  await stays("asked");

  // The older devices' own access is covered as well, and an agent never removes any.
  const kept = await sam("POST", "/api/auth/api-tokens", { json: { name: "kept", scope: "agents", password: PASSWORD } });
  assert.equal((await asNew("DELETE", `/api/auth/api-tokens/${kept.data.id}`, { password: PASSWORD })).status, 403);
  const [mine] = (await asNew("GET", "/api/auth/passkeys")).data.passkeys;
  assert.equal((await asNew("DELETE", `/api/auth/passkeys/${mine.id}`)).status, 204, "its own passkey asks nothing");
  assert.equal((await call("DELETE", `/api/auth/sessions/${older.id}`, { token: agentToken(master, "alex-agent") })).status, 403);

  // With the password: done, and the others hear about it.
  assert.equal((await asNew("DELETE", `/api/auth/sessions/${older.id}`, { password: PASSWORD })).status, 200);
  await pause(100);
  const names = (await fs.readdir(data)).filter((name) => /feed|notif/.test(name));
  const feed = (await Promise.all(names.map((name) => fs.readFile(path.join(data, name), "utf8").catch(() => "")))).join("");
  assert.match(feed, /A new device removed access/);

  // The device that allowed it keeps the last word.
  assert.equal((await sam("POST", `/api/auth/devices/${own.deviceId}/not-me`)).status, 200, "a device it let in needs no password");
  assert.equal((await asNew("GET", "/api/profiles")).status, 401);
});

test("the waiting request handed over after a single sign-on is read once, from the cookie only", options, async (t) => {
  const { call } = await setup(t);
  const waiting = { status: "approval", request: "x.1.y", code: "ABC DEF" };
  const cookie = `__Host-noyau_waiting=${encodeURIComponent(JSON.stringify(waiting))}`;
  const resume = (input) => call("POST", "/api/auth/device-approval/resume", { from: NET, json: {}, ...input });
  const read = await resume({ cookie });
  assert.deepEqual([read.status, read.data], [200, { waiting }]);
  assert.match(String(read.headers["set-cookie"]), /__Host-noyau_waiting=; .*Max-Age=0/);
  assert.deepEqual((await resume({})).data, { waiting: null });
  assert.deepEqual((await resume({ json: waiting })).data, { waiting: null });
  assert.deepEqual((await resume({ cookie: "__Host-noyau_waiting=%7Bbroken" })).data, { waiting: null });
  assert.equal((await call("POST", "/api/auth/device-approval/resume", { from: { ...NET, "sec-fetch-site": "cross-site", origin: "https://evil.example" }, cookie, json: {} })).status, 403);
});
