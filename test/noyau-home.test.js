// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { NativePushService } from "../apps/server/native-push-service.js";
import http from "node:http";
import { NoyauHome, RELAY_HEADER } from "../apps/server/noyau-home.js";
import { registerNoyauHomeRoutes, relayedRequestMiddleware } from "../apps/server/noyau-home-routes.js";
import { decodeFrame, encodeFrame, FRAME, forwardableHeaders, hostOnlyCookie, normalizePairingCode, signedMessage, verifyEd25519 } from "../packages/shared/noyau-home-protocol.js";

const dirs = [];
after(async () => { await Promise.all(dirs.map((dir) => fs.rm(dir, { recursive: true, force: true }))); });
async function newHome(options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-test-")); dirs.push(dir);
  const home = new NoyauHome({ dataDir: dir, relayUrl: "http://relay.invalid", localPort: 1, log: { warn() {} }, ...options });
  await home.load();
  return home;
}
const fakeRequest = (headers, remoteAddress = "127.0.0.1") => ({ headers: { ...headers }, socket: { remoteAddress } });

test("protocol: frames, forwarded headers, cookies, codes", () => {
  const frame = decodeFrame(encodeFrame(FRAME.REQ_HEAD, 7, { method: "GET" }));
  assert.equal(frame.type, FRAME.REQ_HEAD); assert.equal(frame.stream, 7); assert.equal(JSON.parse(new TextDecoder().decode(frame.payload)).method, "GET");
  const headers = forwardableHeaders(Object.entries({ host: "a", connection: "keep-alive", "x-nh-ip": "1", "x-noyau-home-relay": "s", "cf-ray": "r", "x-forwarded-for": "6", Accept: "text/html" }));
  assert.deepEqual(headers, [["accept", "text/html"]]);
  assert.equal(hostOnlyCookie("a=1; Domain=.example.com; Path=/; Secure"), "a=1; Path=/; Secure");
  assert.equal(normalizePairingCode("abcd efgh"), "ABCD-EFGH");
  assert.notEqual(signedMessage.tunnel({ instanceId: "ins_a", timestamp: 1, nonce: "n" }), signedMessage.pairPoll({ pairingId: "ins_a", timestamp: 1, nonce: "n" }));
});

test("private identity, relayed requests told by the tunnel's connection or secret, never by a forged header", async () => {
  const home = await newHome();
  const stat = await fs.stat(path.join(home.dir, "identity.json"));
  assert.equal(stat.mode & 0o777, 0o600);
  const seen = [];
  const server = http.createServer((request, response) => { seen.push([request.headers["x-noyau-home-relay"], home.isRelayed(request)]); response.end(); });
  const port = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const get = (options) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, ...options }, (response) => { response.resume(); response.on("end", resolve); }).on("error", reject));
  await get({ agent: home.tunnelAgent });
  await get({ headers: { "x-noyau-home-relay": "forged", "x-forwarded-for": "203.0.113.9" } });
  assert.deepEqual(seen, [[undefined, true], ["forged", false]]);
  const [tunnelPort] = home.tunnelPorts;
  assert.equal(home.isRelayed({ headers: {}, socket: { remoteAddress: "192.168.1.20", remotePort: tunnelPort } }), false, "same port on another machine");
  const own = (value, address) => { const request = fakeRequest({ [RELAY_HEADER]: value }, address); const answer = home.isRelayed(request); assert.equal(request.headers[RELAY_HEADER], undefined, "removed, authentic or not"); assert.equal(home.isRelayed(request), answer, "same answer once removed"); return answer; };
  assert.deepEqual([own(home.relaySecret), own(home.relaySecret, "192.168.1.20"), own(`${home.relaySecret}x`), own("")], [true, false, false, false]);
  home.tunnelAgent.destroy(); server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  for (let index = 0; index < 100 && home.tunnelPorts.size; index += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(home.tunnelPorts.size, 0, "a closed connection is forgotten");
  assert.equal(home.status().phase, "unpaired");
  await assert.rejects(home.setEnabled(true), /Pair this machine/);
  home.close();
});

test("pairing: when a second code is refused, the one on screen still works", async () => {
  const registered = new Map();
  let isRefusing = false;
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetchImpl = async (url, { body }) => {
    const { publicKey, timestamp, nonce, signature } = JSON.parse(body);
    const poll = /pairings\/([^/]+)\/poll$/.exec(url)?.[1];
    if (!poll) {
      if (isRefusing) return reply(429, { error: "Too many requests" });
      const id = `pair_${registered.size + 1}`;
      registered.set(id, publicKey);
      return reply(201, { pairingId: id, code: `CODE-000${registered.size}`, approveUrl: "https://relay.invalid/pair", expiresAt: Date.now() + 60_000, fingerprint: "F" });
    }
    const isSigned = await verifyEd25519(registered.get(poll), signature, signedMessage.pairPoll({ pairingId: poll, timestamp, nonce }));
    return isSigned ? reply(200, { status: "pending" }) : reply(401, { error: "Signature invalide." });
  };
  const home = await newHome({ fetchImpl });
  await home.startPairing("Atlas");
  isRefusing = true;
  await assert.rejects(home.startPairing("Atlas"), /Too many requests/);
  assert.equal(home.status().pairing.code, "CODE-0001");
  assert.equal((await home.poll()).phase, "pairing");
  isRefusing = false;
  assert.equal((await home.startPairing("Atlas")).pairing.code, "CODE-0002");
  assert.equal((await home.poll()).phase, "pairing", "the new code answers with the new key");
  assert.equal(JSON.parse(await fs.readFile(path.join(home.dir, "identity.json"), "utf8")).publicKey, registered.get("pair_2"));
  home.close();
});

test("middleware: relayed request marked HTTPS with the visitor IP, forged header removed", async () => {
  const home = await newHome();
  const middleware = relayedRequestMiddleware(home);
  home.tunnelPorts.add(50_000);
  const relayed = fakeRequest({ "x-forwarded-for": "203.0.113.9" });
  relayed.socket.remotePort = 50_000;
  middleware(relayed, null, () => {});
  assert.equal(relayed.noyauHome, true); assert.equal(relayed.secure, true); assert.equal(relayed.ip, "203.0.113.9"); assert.equal(relayed.protocol, "https");
  const forged = fakeRequest({ "x-noyau-home-relay": "faux", "x-forwarded-for": "6.6.6.6" }, "192.168.1.20");
  middleware(forged, null, () => {});
  assert.equal(forged.noyauHome, undefined);
  home.close();
});

test("routes: admin only", async () => {
  const routes = new Map();
  const app = { get: (route, handler) => routes.set(`GET ${route}`, handler), post: (route, handler) => routes.set(`POST ${route}`, handler), delete: (route, handler) => routes.set(`DELETE ${route}`, handler) };
  const home = { status: () => ({ phase: "unpaired" }), setEnabled: async () => ({ phase: "off" }) };
  registerNoyauHomeRoutes(app, { isAdmin: (request) => request.admin, home });
  const call = async (key, request) => { let status = 200; let body; const response = { status(code) { status = code; return this; }, set() { return this; }, json(value) { body = value; return this; } }; await routes.get(key)(request, response, (error) => { throw error; }); return { status, body }; };
  assert.equal((await call("GET /api/noyau-home", { admin: false })).status, 403);
  assert.deepEqual((await call("GET /api/noyau-home", { admin: true })).body, { phase: "unpaired", transport: "direct" });
  assert.equal((await call("POST /api/noyau-home/enabled", { admin: true, body: { enabled: "oui" } })).status, 400);
  assert.deepEqual((await call("POST /api/noyau-home/enabled", { admin: true, body: { enabled: false } })).body, { phase: "off" });
  assert.ok(routes.has("DELETE /api/noyau-home") && routes.has("POST /api/noyau-home/pair") && routes.has("POST /api/noyau-home/pair/cancel"));
});

test("native push: without local keys, goes through Noyau Connect", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-push-")); dirs.push(dir);
  const sent = [];
  const relay = { online: true, pushAvailable(platform) { return this.online && platform === "ios"; }, async push(devices) { sent.push(...devices); return devices.map((device) => (device.token.startsWith("dead") ? { ok: false, unregistered: true } : { ok: true })); } };
  const push = new NativePushService({ file: path.join(dir, "devices.json"), fcmFile: "", apnsFile: "", relay });
  await push.load();
  assert.deepEqual(push.status(), { ios: true, android: false });
  await assert.rejects(push.subscribe("p1", { platform: "android", token: "x".repeat(30), deviceId: "device-01" }), /not configured/);
  await push.subscribe("p1", { platform: "ios", token: "ab".repeat(32), deviceId: "device-01" });
  await push.subscribe("p1", { platform: "ios", token: "dead".repeat(16), deviceId: "device-02" });
  assert.equal(await push.send({ title: "t" }, "p1"), 1);
  assert.equal(sent.length, 2);
  assert.equal(push.devices("p1").length, 1);
  relay.online = false;
  await assert.rejects(push.send({ title: "t" }, "p1"), /unavailable/);
});

test("native push: device linked to another account by the relay, removed without retry", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-push-")); dirs.push(dir);
  const sent = [];
  const relay = { pushAvailable: () => true, async push(devices) { sent.push(...devices); return devices.map((device) => (device.token.startsWith("ee") ? { ok: false, error: "foreign" } : { ok: true })); } };
  const push = new NativePushService({ file: path.join(dir, "devices.json"), fcmFile: "", apnsFile: "", relay });
  await push.load();
  await push.subscribe("p1", { platform: "ios", token: "ab".repeat(32), deviceId: "device-01" });
  await push.subscribe("p1", { platform: "ios", token: "ee".repeat(32), deviceId: "device-02" });
  const warn = console.warn; const warnings = []; console.warn = (...args) => warnings.push(args.join(" "));
  try { assert.equal(await push.send({ title: "t" }, "p1"), 1); } finally { console.warn = warn; }
  assert.equal(warnings.length, 1); assert.match(warnings[0], /another account/); assert.ok(!warnings[0].includes("ee".repeat(32)));
  assert.deepEqual(push.devices("p1").map((device) => device.deviceId), ["device-01"]);
  assert.equal(await push.send({ title: "t" }, "p1"), 1);
  assert.equal(sent.length, 3);
});
