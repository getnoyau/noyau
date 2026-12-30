// SPDX-License-Identifier: AGPL-3.0-only
// Every way into an account, from the Internet and from home, on a real server. The tunnel has its own test
// (test/noyau-connect-device.test.js), the access key too (remote-key.integration.test.js).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { root } from "./test-support/real-server.js";
import { cookieOf, cookiesOf, NET, options, PASSWORD, pause, setup } from "./test-support/sign-in.js";

const shape = (response) => ({ status: response.status, keys: Object.keys(response.data).sort(), state: response.data.status, device: response.data.device, address: response.data.address, codeLength: response.data.code.length, secretLength: response.data.request.length, cookies: cookiesOf(response) });

test("password from the Internet: waits, then opens one session once allowed", options, async (t) => {
  const { master, sam, kim, alex, signIn, poll, waitingFor, answer, call } = await setup(t);
  const right = await signIn(NET);
  assert.equal(right.status, 202, JSON.stringify(right.data));
  assert.equal(right.data.token, undefined);
  assert.deepEqual(cookiesOf(right), [], "no session, no known device");
  const wrong = await signIn(NET, { password: "mauvais-mot-de-passe" });
  const nobody = await signIn(NET, { identifier: "nobody" });
  assert.deepEqual(shape(wrong), shape(right), "a wrong password gets the same answer");
  assert.deepEqual(shape(nobody), shape(right), "an unknown account too");

  const [entry, ...others] = await waitingFor(sam);
  assert.equal(others.length, 0, "only the right password reaches the owner");
  assert.equal(entry.code, right.data.code);
  assert.deepEqual([entry.device, entry.address], [right.data.device, right.data.address], "both sides show the same device and origin");
  assert.deepEqual((await kim("GET", "/api/auth/device-requests")).data.requests, [], "another account sees nothing");
  assert.equal((await answer(kim, entry.id, true)).status, 404, "another account cannot answer");

  const agent = (method, url, options_) => call(method, url, { token: agentToken(master, "alex-agent"), ...options_ });
  assert.ok([401, 403].includes((await agent("POST", "/api/auth/device-requests/answer", { json: { id: entry.id, approve: true } })).status), "an agent cannot answer");
  const token = await sam("POST", "/api/auth/api-tokens", { json: { name: "script", scope: "full", password: PASSWORD } });
  assert.equal(token.status, 201, JSON.stringify(token.data));
  assert.equal((await call("POST", "/api/auth/device-requests/answer", { token: token.data.token, json: { id: entry.id, approve: true } })).status, 403, "an API token cannot answer");

  const before = await poll(right);
  assert.deepEqual(before.data, { status: "waiting" });
  assert.deepEqual((await poll(wrong)).data, before.data);
  const both = await Promise.all([answer(sam, entry.id, true), answer(sam, entry.id, true)]);
  assert.deepEqual(both.map((item) => item.status).sort(), [200, 404], "two answers at once count as one");
  const collected = await Promise.all([poll(right), poll(right), poll(right)]);
  assert.equal(collected.filter((item) => item.data.status === "approved").length, 1, "one session");
  assert.equal((await poll(right)).data.status, "waiting", "a collected request cannot be replayed");
  assert.equal((await poll(wrong)).data.status, "waiting");
  const opened = collected.find((item) => item.data.status === "approved");
  const session = cookieOf(opened, "noyau_session");
  assert.equal((await call("GET", "/api/auth/session", { from: NET, cookie: session })).status, 200);
  assert.equal((await signIn(NET, { cookie: cookieOf(opened, "noyau_device") })).status, 200, "the device is known from now on");
  assert.equal((await signIn({})).status, 200, "at home nothing changes");
  assert.equal((await alex("GET", "/api/auth/device-requests")).status, 200);
});

test("a refusal, a new password and too many requests all stay silent", options, async (t) => {
  const { sam, signIn, poll, waitingFor, answer, call } = await setup(t);
  const first = await signIn(NET); const second = await signIn({ "x-forwarded-for": "198.51.100.7" });
  const [entry] = await waitingFor(sam);
  assert.equal((await answer(sam, entry.id, false)).status, 200);
  assert.deepEqual(await waitingFor(sam), [], "refusing ends every waiting request of the account");
  for (const waiting of [first, second]) assert.deepEqual((await poll(waiting)).data, { status: "waiting" }, "a refusal does not say the password was right");

  const more = [];
  for (let index = 0; index < 3; index += 1) more.push(await signIn({ "x-forwarded-for": `198.51.100.${20 + index}` }));
  assert.equal((await waitingFor(sam)).length, 3);
  assert.equal((await signIn(NET)).status, 429, "right passwords count towards the limit as well");
  const before = await waitingFor(sam);
  assert.equal((await answer(sam, before[0].id, true)).status, 200);
  const changed = await sam("PATCH", "/api/profiles/sam", { json: { password: "nouveau-secret-42", currentPassword: PASSWORD } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.deepEqual(await waitingFor(sam), [], "a new password ends the waiting requests");
  for (const waiting of more) assert.equal((await poll(waiting)).data.status, "waiting", "even one that was allowed but not collected");
  assert.equal((await call("POST", "/api/auth/device-approval", { from: NET, json: { request: `${"a".repeat(43)}.${Date.now() + 60_000}.${"b".repeat(43)}` } })).data.status, "expired", "a guessed secret opens nothing");
});

test("the other ways in, from the Internet", options, async (t) => {
  const { master, alex, sam, data, dir, call, poll, waitingFor, signIn, port } = await setup(t);
  // Access key typed on the sign-in screen, and account switch.
  const key = await call("POST", "/api/auth", { from: NET, json: { password: master } });
  assert.equal(key.status, 202);
  assert.equal((await call("POST", "/api/auth", { from: NET, json: { password: "not-the-key" } })).status, 202, "a wrong key gets the same answer");
  assert.equal((await call("POST", "/api/auth", { json: { password: master } })).status, 200, "at home the key still opens");
  const switched = await call("POST", "/api/auth/switch", { from: NET, json: { profileId: "kim", password: PASSWORD } });
  assert.equal(switched.status, 202);
  assert.equal((await call("POST", "/api/auth/switch", { json: { profileId: "kim", password: PASSWORD } })).status, 200);

  // The command on this computer lets one in; the same call from the Internet, or by an agent, does not.
  const list = await alex("GET", "/api/auth/device-requests");
  assert.equal(list.data.requests.length, 2, "the command sees every account");
  assert.equal((await call("POST", "/api/auth/device-requests/answer", { from: NET, token: master, json: { code: key.data.code, approve: true } })).status, 401);
  assert.equal((await call("POST", "/api/auth/device-requests/answer", { token: agentToken(master, "alex-agent"), json: { code: key.data.code, approve: true } })).status, 403);
  const env = { PATH: process.env.PATH, HOME: path.join(dir, "home"), NOYAU_DATA_DIR: data, PORT: String(port) };
  const command = (args, extra = {}) => spawnSync(process.execPath, ["apps/server/bin/noyau.mjs", "devices", ...args], { cwd: root, env: { ...env, ...extra }, encoding: "utf8" });
  assert.equal(command(["approve", key.data.code], { NOYAU_AGENT_TOKEN: "nya_x" }).status, 1, "refused in an agent's terminal");
  assert.equal(command(["approve", "ZZZ", "ZZZ"]).status, 1);
  const approved = command(["approve", ...key.data.code.split(" ")]);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr);
  const opened = await poll(key);
  assert.equal(opened.data.profile.id, "alex");
  const person = { cookie: cookieOf(opened, "noyau_session"), from: { ...NET, "sec-fetch-site": "same-origin" } };

  // An invitation and a reset link stand for the approval of the administrator who made them.
  const invited = await call("POST", "/api/admin/users", { ...person, json: { name: "Robin", role: "user" } });
  assert.equal(invited.status, 201, JSON.stringify(invited.data));
  const code = invited.data.invitation?.code;
  assert.ok(code, JSON.stringify(invited.data));
  const accepted = await call("POST", "/api/auth/invitation", { from: NET, json: { code, password: "robin-secret-42" } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal((await signIn(NET, { identifier: "robin", password: "robin-secret-42" })).status, 202, "a second device of that account waits");
  const reset = await call("POST", "/api/admin/users/sam/reset-link", person);
  assert.equal((await call("POST", "/api/auth/invitation", { from: NET, json: { code: reset.data.invitation.code, password: "sam-secret-4242" } })).status, 200);
  assert.equal((await sam("GET", "/api/auth/session")).status, 401, "a reset signs the other devices out");

  // Biometric unlock: the secret was given to that phone after its password.
  const home = await signIn({}, { password: "sam-secret-4242" });
  const enrolled = await call("POST", "/api/auth/biometric/devices", { token: home.data.token, json: { platform: "ios", name: "Phone", password: "sam-secret-4242" } });
  assert.equal(enrolled.status, 201, JSON.stringify(enrolled.data));
  assert.equal((await call("POST", "/api/auth/biometric/session", { from: NET, json: { id: enrolled.data.id, token: enrolled.data.token } })).status, 200);
  assert.equal((await call("POST", "/api/auth/biometric/session", { from: NET, json: { id: enrolled.data.id, token: "x".repeat(43) } })).status, 401);
  // Wi-Fi pairing stays on the local network.
  assert.equal((await call("POST", "/api/pairing/ready", { from: NET, json: {} })).status, 403);
  assert.ok((await waitingFor(alex)).length >= 1);
});

test("It was not me: the device, those it let in and what they made are gone", options, async (t) => {
  const { sam, call, signIn, poll, waitingFor, answer, data } = await setup(t);
  const enter = async (who) => { const waiting = await signIn(NET); const [entry] = await waitingFor(who); assert.equal((await answer(who, entry.id, true)).status, 200); const opened = await poll(waiting); assert.equal(opened.data.status, "approved"); return opened; };
  const bad = await enter(sam);
  const as = (opened) => (method, url, input = {}) => call(method, url, { from: NET, token: opened.data.token, ...input });
  const second = await enter(as(bad));
  const token = await as(bad)("POST", "/api/auth/api-tokens", { json: { name: "kept", scope: "full", password: PASSWORD } });
  assert.equal(token.status, 201);
  await pause(100);
  const feed = JSON.stringify((await fs.readFile(path.join(data, "notifications.json"), "utf8").catch(async () => { const names = await fs.readdir(data); return (await Promise.all(names.filter((name) => /feed|notif/.test(name)).map((name) => fs.readFile(path.join(data, name), "utf8").catch(() => "")))).join(""); })));
  assert.match(feed, /API token added from a new device/);
  assert.match(feed, /New device signed in/);
  const sessions = (await sam("GET", "/api/auth/sessions")).data.sessions;
  const target = sessions.find((session) => session.deviceId && !session.current && session.address === "203.0.113.x");
  const oldest = sessions.filter((session) => session.address === "203.0.113.x").sort((a, b) => a.createdAt - b.createdAt)[0];
  assert.ok(target && oldest);
  assert.equal((await as(bad)("POST", `/api/auth/devices/${oldest.deviceId}/not-me`)).status, 409, "not the device in use");
  assert.equal((await sam("POST", `/api/auth/devices/${oldest.deviceId}/not-me`, { json: { password: PASSWORD } })).status, 200);
  assert.equal((await as(bad)("GET", "/api/profiles")).status, 401);
  assert.equal((await as(second)("GET", "/api/profiles")).status, 401, "the device it let in goes too");
  assert.equal((await call("GET", "/api/sessions", { token: token.data.token })).status, 401, "and the token it made");
  assert.equal((await signIn(NET, { cookie: cookieOf(bad, "noyau_device") })).status, 202, "it is not known any more");
  assert.equal((await sam("GET", "/api/profiles")).status, 200);
});

test("turning the approval off asks for the password", options, async (t) => {
  const { alex, call, signIn, master } = await setup(t);
  const login = await call("POST", "/api/auth", { json: { password: master } });
  const admin = (method, json) => call(method, "/api/auth/device-approval/settings", { token: login.data.token, json });
  assert.equal((await admin("GET")).data.enabled, true);
  assert.equal((await admin("PUT", { enabled: false })).status, 401);
  assert.equal((await alex("PUT", "/api/auth/device-approval/settings", { json: { enabled: false } })).status, 403, "the access key alone cannot");
  assert.equal((await signIn(NET)).status, 202);
});
