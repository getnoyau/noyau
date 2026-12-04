// SPDX-License-Identifier: AGPL-3.0-only
// Wi-Fi pairing on a real server, with a fake phone that measures the certificate key itself (as the native plugin does).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import https from "node:https";
import test from "node:test";
import { hasTmux, startServer } from "./test-support/real-server.js";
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

test("a non-admin pairs a phone over the LAN, only through their own window", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  const call = phone(server.port);

  await assert.rejects(beginPairing({ call, device: "Pixel test" }), { code: "no-window" }, "no window open: refused, nobody asked");
  assert.equal((await phone(server.port, { origin: "https://evil.example" })("/api/pairing/start", {})).body.code, "browser", "browser pages cannot drive the protocol");

  const opened = await server.sam("POST", "/api/pairing/window");
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  assert.ok(opened.data.window.expiresAt > Date.now());
  assert.match(opened.data.link.url, /^https:\/\//);
  assert.equal((await server.kim("POST", "/api/pairing/window")).data.code, "window-busy", "one window for the whole server");

  const pairing = await beginPairing({ call, device: "Pixel test" });
  const samView = await server.sam("GET", "/api/pairing/window");
  assert.equal(samView.data.request.code, pairing.code, "the same code on the computer and the phone");
  assert.equal(samView.data.request.device, "Pixel test");
  const kimView = await server.kim("GET", "/api/pairing/window");
  assert.equal(kimView.data.request, null, "another account never sees the request");
  assert.equal((await server.alex("GET", "/api/pairing/window")).data.request, null, "not even an admin");

  assert.equal((await server.kim("POST", "/api/pairing/decide", { json: { pairingId: samView.data.request.id, approve: true } })).status, 404, "nobody approves for another profile");
  assert.equal((await server.alex("POST", "/api/pairing/decide", { json: { pairingId: samView.data.request.id, approve: true } })).status, 404);
  assert.deepEqual(await pollPairing({ call, pairing }), { state: "pending" }, "no token before approval");

  assert.equal((await server.sam("POST", "/api/pairing/decide", { json: { pairingId: samView.data.request.id, approve: true } })).status, 200);
  const done = await pollPairing({ call, pairing });
  assert.equal(done.state, "approved");
  assert.equal(done.profile.id, "sam");
  assert.deepEqual(await pollPairing({ call, pairing }), { state: "expired" }, "delivered once");

  const session = await server.anyone(done.token)("GET", "/api/auth/session");
  assert.equal(session.data.profile.name, "Sam", "the token is for the profile that approved");
  const own = await server.sam("GET", "/api/auth/sessions");
  const device = own.data.sessions.find((item) => item.device === "Pixel test");
  assert.ok(device, "listed in the account's own devices");
  assert.ok((await server.alex("GET", "/api/admin/sessions")).data.sessions.some((item) => item.id === device.id), "and in Administration");
  assert.equal((await server.sam("DELETE", `/api/auth/sessions/${device.id}`)).status, 200);
  assert.equal((await server.anyone(done.token)("GET", "/api/auth/session")).status, 401, "revoked like any session");

  // Admin switch: pairing off for everyone.
  assert.equal((await server.sam("PUT", "/api/pairing/settings", { json: { pairing: false } })).status, 403);
  const off = await server.alex("PUT", "/api/pairing/settings", { json: { pairing: false, visible: false } });
  assert.equal(off.status, 200);
  assert.equal(off.data.pairing, false);
  assert.equal(off.data.announcing, false);
  assert.equal((await server.sam("POST", "/api/pairing/window")).data.code, "pairing-disabled");
  await server.alex("PUT", "/api/pairing/settings", { json: { pairing: true } });
  assert.equal((await server.kim("POST", "/api/pairing/window")).status, 200, "the window closed after one phone");
});
