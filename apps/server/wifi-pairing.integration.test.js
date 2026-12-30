// SPDX-License-Identifier: AGPL-3.0-only
// Wi-Fi pairing on a real server, with a fake phone that measures the certificate key itself (as the native plugin does).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import https from "node:https";
import test from "node:test";
import { hasTmux, startServer } from "./test-support/real-server.js";
import { PASSWORD } from "./test-support/sign-in.js";
import { beginPairing, pollPairing } from "../../packages/shared/wifi-pairing-phone.js";

function phone(port, headers = {}) {
  return (path, json) => new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(json));
    const req = https.request({ host: "127.0.0.1", port, method: "POST", path, agent: false, rejectUnauthorized: false, headers: { "content-type": "application/json", "content-length": body.length, ...headers } }, (res) => {
      const der = res.socket.getPeerX509Certificate().publicKey.export({ type: "spki", format: "der" });
      const spki = crypto.createHash("sha256").update(der).digest("base64");
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => { let parsed = null; try { parsed = JSON.parse(Buffer.concat(chunks).toString()); } catch {} resolve({ status: res.statusCode, body: parsed, spki }); });
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("a phone on this machine is refused without the test switch", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  await assert.rejects(beginPairing({ call: phone(server.port), device: "x" }), { code: "not-lan" });
});

test("a phone on the private network is allowed from a signed-in page, into that person's account", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t, { env: { NOYAU_TEST_PAIRING_LOOPBACK: "1" } });
  const call = phone(server.port);

  assert.equal((await phone(server.port, { "x-forwarded-for": "203.0.113.9" })("/api/pairing/start", {})).body.code, "forwarded");
  assert.equal((await phone(server.port, { origin: "https://evil.example" })("/api/pairing/start", {})).body.code, "browser", "browser pages cannot drive the protocol");
  assert.equal((await server.sam("GET", "/api/pairing/request")).data.request, null);
  const settings = await server.sam("GET", "/api/pairing/window");
  assert.match(settings.data.link.url, /^https:\/\//);

  const pairing = await beginPairing({ call, device: "Pixel test" });
  for (const person of [server.sam, server.kim]) {
    const view = await person("GET", "/api/pairing/request");
    assert.equal(view.data.request.device, "Pixel test", "on every signed-in page");
    assert.equal(JSON.stringify(view.data).includes(pairing.code.slice(-3) + '"'), false, "the page is never told the code");
  }
  assert.equal((await server.alex("GET", "/api/pairing/request")).data.code, "person-only", "the access key is not a person");
  assert.equal((await server.kim("GET", "/api/pairing/request")).data.account.name, "Kim", "each page names its own account");
  const { id } = (await server.sam("GET", "/api/pairing/request")).data.request;
  const digits = pairing.code.slice(-3);
  assert.deepEqual(await pollPairing({ call, pairing }), { state: "pending" }, "no token before approval");

  assert.equal((await server.alex("POST", "/api/pairing/decide", { json: { pairingId: id, approve: true, digits } })).status, 403, "nor may it allow a phone");
  assert.equal((await server.sam("POST", "/api/pairing/decide", { json: { pairingId: id, approve: true } })).data.code, "digits-required");
  assert.equal((await server.sam("POST", "/api/pairing/decide", { json: { pairingId: id, approve: true, digits } })).status, 200);
  assert.equal((await server.kim("POST", "/api/pairing/decide", { json: { pairingId: id, approve: true, digits } })).status, 404, "answered once");
  const done = await pollPairing({ call, pairing });
  assert.equal(done.state, "approved");
  assert.equal(done.profile.id, "sam");
  assert.equal((await pollPairing({ call, pairing })).token, done.token, "a lost reply can be asked again, without a second session");

  const session = await server.anyone(done.token)("GET", "/api/auth/session");
  assert.equal(session.data.profile.name, "Sam", "the token is for the person who allowed it");
  const own = await server.sam("GET", "/api/auth/sessions");
  const device = own.data.sessions.find((item) => item.device === "Pixel test");
  assert.ok(device, "listed in the account's own devices");
  assert.ok((await server.alex("GET", "/api/admin/sessions")).data.sessions.some((item) => item.id === device.id), "and in Administration");
  assert.equal((await server.sam("DELETE", `/api/auth/sessions/${device.id}`)).status, 200);
  assert.equal((await server.anyone(done.token)("GET", "/api/auth/session")).status, 401, "revoked like any session");

  // A phone is tied to the device that allowed it: "It was not me" on that device takes the phone with it.
  const other = await server.anyone("")("POST", "/api/auth", { json: { profileId: "sam", password: PASSWORD } });
  const stranger = server.anyone(other.data.token);
  const second = await beginPairing({ call, device: "Second phone" });
  const asked = (await stranger("GET", "/api/pairing/request")).data.request;
  assert.equal((await stranger("POST", "/api/pairing/decide", { json: { pairingId: asked.id, approve: true, digits: second.code.slice(-3) } })).status, 200);
  const paired = server.anyone((await pollPairing({ call, pairing: second })).token);
  const strangerSession = (await stranger("GET", "/api/auth/sessions")).data.sessions.find((item) => item.current);
  const upward = await paired("DELETE", `/api/auth/sessions/${strangerSession.id}`, { json: { password: PASSWORD } });
  assert.deepEqual([upward.status, upward.data.code], [403, "device-too-new"], "the phone cannot throw out the device that allowed it");
  assert.equal((await server.sam("POST", `/api/auth/devices/${strangerSession.deviceId}/not-me`, { json: { password: PASSWORD } })).status, 200);
  assert.equal((await paired("GET", "/api/auth/session")).status, 401, "gone with the device that allowed it");

  // Admin switch: pairing off for everyone.
  assert.equal((await server.sam("PUT", "/api/pairing/settings", { json: { pairing: false } })).status, 403);
  const off = await server.alex("PUT", "/api/pairing/settings", { json: { pairing: false, visible: false } });
  assert.equal(off.status, 200);
  assert.equal(off.data.pairing, false);
  assert.equal(off.data.announcing, false);
  await assert.rejects(beginPairing({ call, device: "Pixel test" }), { code: "pairing-disabled" });
});
