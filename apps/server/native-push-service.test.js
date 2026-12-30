// SPDX-License-Identifier: AGPL-3.0-only
// Apple keeps two addresses: production for apps from the store or TestFlight, sandbox for development builds. Two local
// HTTP/2 servers stand for them; nothing here reaches Apple.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NativePushService } from "./native-push-service.js";

const PRODUCTION = "https://api.push.apple.com", SANDBOX = "https://api.sandbox.push.apple.com";
const TOKEN = "a1".repeat(32), OTHER_TOKEN = "b2".repeat(32);
const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const BAD = [400, "BadDeviceToken"];

/** `answers[address]` is [status, reason], or a function of the token giving it; null never answers. */
async function setup(t, answers, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-apns-"));
  const asked = [], origins = {}, servers = [], sessions = new Set();
  for (const address of [PRODUCTION, SANDBOX]) {
    const server = http2.createServer();
    server.on("session", (session) => { sessions.add(session); session.on("error", () => {}); });
    server.on("stream", (stream, headers) => {
      const token = headers[":path"].split("/").pop();
      asked.push([address === SANDBOX ? "sandbox" : "production", token]);
      const answer = typeof answers[address] === "function" ? answers[address](token) : answers[address];
      stream.on("error", () => {});
      if (!answer) return;
      stream.respond({ ":status": answer[0] });
      stream.end(answer[1] ? JSON.stringify({ reason: answer[1] }) : "");
    });
    await new Promise((resolve) => { server.listen(0, "127.0.0.1", () => resolve(null)); });
    origins[address] = `http://127.0.0.1:${server.address().port}`;
    servers.push(server);
  }
  const lines = [];
  for (const level of ["info", "warn"]) t.mock.method(console, level, (line) => lines.push(String(line)));
  t.after(async () => { for (const session of sessions) session.destroy(); for (const server of servers) server.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const file = path.join(dir, "push.json");
  const open = async () => {
    const service = new NativePushService({ file, apnsKeyId: "KEY", apnsTeamId: "TEAM", fcmFile: "", apnsFile: "", apnsSandbox: false, connect: (address) => http2.connect(origins[address]), ...options });
    await service.load();
    service.apnsKey = privateKey;
    return service;
  };
  const push = await open();
  const register = (token = TOKEN, deviceId = "iphone-0001") => push.subscribe("alex", { platform: "ios", token, deviceId });
  await register();
  const take = () => asked.splice(0).map(([address]) => address);
  return { push, open, register, asked, take, lines, send: (service = push) => service.send({ title: "Hello" }, "alex") };
}

test("a development build is found at Apple's other address, which is then used directly", async (t) => {
  const { push, open, register, take, send, lines } = await setup(t, { [PRODUCTION]: BAD, [SANDBOX]: [200] });
  assert.equal(await send(), 1);
  assert.deepEqual(take(), ["production", "sandbox"]);
  assert.equal(await send(), 1);
  assert.deepEqual(take(), ["sandbox"], "remembered");
  assert.equal(await send(await open()), 1);
  assert.deepEqual(take(), ["sandbox"], "after a restart too");
  await register();
  await send();
  assert.deepEqual(take(), ["sandbox"], "the same token registered again keeps it");
  await register(OTHER_TOKEN);
  await send();
  assert.deepEqual(take(), ["production", "sandbox"], "a new token starts again");
  assert.equal(push.devices("alex").length, 1);
  assert.ok(!lines.join("\n").includes(TOKEN) && !lines.join("\n").includes(OTHER_TOKEN));
});

test("a remembered address that stops knowing the device gives way to the other one", async (t) => {
  const answers = { [PRODUCTION]: BAD, [SANDBOX]: [200] };
  const { send, take } = await setup(t, answers);
  await send();
  Object.assign(answers, { [PRODUCTION]: [200], [SANDBOX]: BAD });
  take();
  assert.equal(await send(), 1);
  assert.equal(await send(), 1);
  assert.deepEqual(take(), ["sandbox", "production", "production"]);
});

test("a device neither address knows is removed, with its reason", async (t) => {
  const { push, send, take, lines } = await setup(t, { [PRODUCTION]: BAD, [SANDBOX]: BAD });
  assert.equal(await send(), 0);
  assert.deepEqual(take(), ["production", "sandbox"]);
  assert.deepEqual(push.devices("alex"), []);
  assert.match(lines.join("\n"), /removed for profile alex: .*BadDeviceToken/);
  assert.ok(!lines.join("\n").includes(TOKEN));
});

test("any other refusal asks one address, removes nothing and logs Apple's reason", async (t) => {
  const answers = { [PRODUCTION]: null, [SANDBOX]: [200] };
  const { push, send, take, lines } = await setup(t, answers);
  for (const [status, reason] of [[400, "DeviceTokenNotForTopic"], [403, "InvalidProviderToken"], [429, "TooManyRequests"], [500, "InternalServerError"], [503, "BadDeviceToken"]]) {
    answers[PRODUCTION] = [status, reason];
    await assert.rejects(send(), { message: `APNs send refused (${status} ${reason}).` });
    assert.deepEqual(take(), ["production"], reason);
  }
  answers[PRODUCTION] = [400, `${TOKEN} is wrong`];
  await assert.rejects(send(), { message: "APNs send refused (400)." });
  answers[PRODUCTION] = [400];
  await assert.rejects(send(), { message: "APNs send refused (400)." });
  assert.equal(push.devices("alex").length, 1);
  assert.match(lines.join("\n"), /failed: APNs send refused \(429 TooManyRequests\)/);
  assert.ok(!lines.join("\n").includes(TOKEN));
});

test("a second address that refuses for another reason removes nothing", async (t) => {
  const { push, send, take } = await setup(t, { [PRODUCTION]: BAD, [SANDBOX]: [403, "BadEnvironmentKeyInToken"] });
  await assert.rejects(send(), { message: "APNs send refused (403 BadEnvironmentKeyInToken)." });
  assert.deepEqual(take(), ["production", "sandbox"]);
  assert.equal(push.devices("alex").length, 1);
});

test("410 removes the device without asking the other address", async (t) => {
  const { push, send, take } = await setup(t, { [PRODUCTION]: [410, "Unregistered"], [SANDBOX]: [200] });
  assert.equal(await send(), 0);
  assert.deepEqual(take(), ["production"]);
  assert.deepEqual(push.devices("alex"), []);
});

test("no answer in time: the other address is not asked, so nothing can arrive twice", async (t) => {
  const { push, send, take } = await setup(t, { [PRODUCTION]: null, [SANDBOX]: [200] }, { apnsTimeoutMs: 300 });
  await assert.rejects(send(), { message: "APNs: timed out." });
  assert.deepEqual(take(), ["production"]);
  assert.equal(push.devices("alex").length, 1);
});

test("NOYAU_APNS_SANDBOX chooses the first address", async (t) => {
  const { send, take } = await setup(t, { [PRODUCTION]: [200], [SANDBOX]: BAD }, { apnsSandbox: true });
  assert.equal(await send(), 1);
  assert.deepEqual(take(), ["sandbox", "production"]);
  await send();
  assert.deepEqual(take(), ["production"]);
});

test("concurrent sends: each notification arrives once per device, and no registration is lost", async (t) => {
  const delivered = [];
  const accept = (own) => (token) => { if (token !== own) return BAD; delivered.push(token); return [200]; };
  const { push, register, send, asked } = await setup(t, { [PRODUCTION]: accept(OTHER_TOKEN), [SANDBOX]: accept(TOKEN) });
  await register(OTHER_TOKEN, "iphone-0002");
  const sending = Array.from({ length: 8 }, () => send());
  await register("c3".repeat(32), "iphone-0003");
  assert.deepEqual(await Promise.all(sending), Array(8).fill(2));
  assert.equal(delivered.filter((token) => token === TOKEN).length, 8);
  assert.equal(delivered.filter((token) => token === OTHER_TOKEN).length, 8);
  assert.deepEqual(push.devices("alex").map(({ deviceId }) => deviceId).sort(), ["iphone-0001", "iphone-0002", "iphone-0003"]);
  asked.length = 0;
  await push.send({ title: "Hello" }, "alex", "iphone-0001");
  assert.deepEqual(asked.map(([address]) => address), ["sandbox"]);
});

test("a delivered notification counts even when its address cannot be saved", async (t) => {
  const { push, send } = await setup(t, { [PRODUCTION]: BAD, [SANDBOX]: [200] });
  t.mock.method(push.store, "set", async () => { throw new Error("disk full"); });
  assert.equal(await send(), 1);
});
