// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { NativePushService } from "../server/native-push-service.js";
import { NoyauHome, RELAY_HEADER } from "../server/noyau-home.js";
import { registerNoyauHomeRoutes, relayedRequestMiddleware } from "../server/noyau-home-routes.js";
import { decodeFrame, encodeFrame, FRAME, forwardableHeaders, hostOnlyCookie, normalizePairingCode, signedMessage } from "../shared/noyau-home-protocol.js";

const dirs = [];
after(async () => { await Promise.all(dirs.map((dir) => fs.rm(dir, { recursive: true, force: true }))); });
async function newHome(options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-test-")); dirs.push(dir);
  const home = new NoyauHome({ dataDir: dir, relayUrl: "http://relay.invalid", localPort: 1, log: { warn() {} }, ...options });
  await home.load();
  return home;
}
const fakeRequest = (headers, remoteAddress = "127.0.0.1") => ({ headers: { ...headers }, socket: { remoteAddress } });

test("protocole : trames, en-têtes transmis, cookies, codes", () => {
  const frame = decodeFrame(encodeFrame(FRAME.REQ_HEAD, 7, { method: "GET" }));
  assert.equal(frame.type, FRAME.REQ_HEAD); assert.equal(frame.stream, 7); assert.equal(JSON.parse(new TextDecoder().decode(frame.payload)).method, "GET");
  const headers = forwardableHeaders(Object.entries({ host: "a", connection: "keep-alive", "x-nh-ip": "1", "x-noyau-home-relay": "s", "cf-ray": "r", "x-forwarded-for": "6", Accept: "text/html" }));
  assert.deepEqual(headers, [["accept", "text/html"]]);
  assert.equal(hostOnlyCookie("a=1; Domain=.example.com; Path=/; Secure"), "a=1; Path=/; Secure");
  assert.equal(normalizePairingCode("abcd efgh"), "ABCD-EFGH");
  assert.notEqual(signedMessage.tunnel({ instanceId: "ins_a", timestamp: 1, nonce: "n" }), signedMessage.pairPoll({ pairingId: "ins_a", timestamp: 1, nonce: "n" }));
});

test("identité privée, secret local reconnu seulement depuis la boucle", async () => {
  const home = await newHome();
  const stat = await fs.stat(path.join(home.dir, "identity.json"));
  assert.equal(stat.mode & 0o777, 0o600);
  assert.equal(home.isRelayed(fakeRequest({ [RELAY_HEADER]: home.relaySecret })), true);
  assert.equal(home.isRelayed(fakeRequest({ [RELAY_HEADER]: home.relaySecret }, "192.168.1.20")), false);
  assert.equal(home.isRelayed(fakeRequest({ [RELAY_HEADER]: `${home.relaySecret}x` })), false);
  assert.equal(home.isRelayed(fakeRequest({})), false);
  assert.equal(home.status().phase, "unpaired");
  await assert.rejects(home.setEnabled(true), /Appaire d'abord/);
  home.close();
});

test("middleware : requête relayée marquée HTTPS avec l'IP du visiteur, en-tête forgé retiré", async () => {
  const home = await newHome();
  const middleware = relayedRequestMiddleware(home);
  const relayed = fakeRequest({ [RELAY_HEADER]: home.relaySecret, "x-forwarded-for": "203.0.113.9" });
  middleware(relayed, null, () => {});
  assert.equal(relayed.noyauHome, true); assert.equal(relayed.secure, true); assert.equal(relayed.ip, "203.0.113.9"); assert.equal(relayed.protocol, "https");
  const forged = fakeRequest({ [RELAY_HEADER]: "faux", "x-forwarded-for": "6.6.6.6" }, "192.168.1.20");
  middleware(forged, null, () => {});
  assert.equal(forged.noyauHome, undefined); assert.equal(forged.headers[RELAY_HEADER], undefined);
  home.close();
});

test("routes : réservées aux administrateurs", async () => {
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

test("push natif : sans clés locales, passe par Noyau Connect", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-push-")); dirs.push(dir);
  const sent = [];
  const relay = { online: true, pushAvailable(platform) { return this.online && platform === "ios"; }, async push(devices) { sent.push(...devices); return devices.map((device) => (device.token.startsWith("dead") ? { ok: false, unregistered: true } : { ok: true })); } };
  const push = new NativePushService({ file: path.join(dir, "devices.json"), fcmFile: "", apnsFile: "", relay });
  await push.load();
  assert.deepEqual(push.status(), { ios: true, android: false });
  await assert.rejects(push.subscribe("p1", { platform: "android", token: "x".repeat(30), deviceId: "device-01" }), /non configuré/);
  await push.subscribe("p1", { platform: "ios", token: "ab".repeat(32), deviceId: "device-01" });
  await push.subscribe("p1", { platform: "ios", token: "dead".repeat(16), deviceId: "device-02" });
  assert.equal(await push.send({ title: "t" }, "p1"), 1);
  assert.equal(sent.length, 2);
  assert.equal(push.devices("p1").length, 1);
  relay.online = false;
  await assert.rejects(push.send({ title: "t" }, "p1"), /indisponible/);
});

test("push natif : appareil lié à un autre compte par le relais, retiré sans réessai", async () => {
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
