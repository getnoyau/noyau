// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { WifiPairing } from "./wifi-pairing.js";
import { registerWifiPairingPublicRoutes } from "./wifi-pairing-routes.js";
import { beginPairing, pollPairing } from "../../packages/shared/wifi-pairing-phone.js";
import { generateKeyPair } from "../../packages/shared/wifi-pairing-protocol.js";

const SPKI = "q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80=";

function setup(options = {}) {
  let clock = 1_000_000;
  const audit = [];
  const issued = [];
  const pairing = new WifiPairing({
    spki: async () => SPKI,
    now: () => clock,
    audit: (action, details) => audit.push({ action, ...details }),
    issue: async (profileId, { device }) => { issued.push({ profileId, device }); return { token: `token-${profileId}`, profile: { id: profileId }, expiresAt: clock + 1000, sessionId: "s1" }; },
    ...options,
  });
  // Fake phone transport straight into the state machine, with the error shape of the HTTP routes.
  const phone = (ip = "192.168.1.20") => async (path, body) => {
    try {
      const result = path.endsWith("/cancel") ? pairing.cancel({ ...body, ip }) : path.endsWith("/ready") ? pairing.ready({ ip }) : path.endsWith("/start") ? await pairing.start({ ...body, ip }) : path.endsWith("/reveal") ? await pairing.reveal({ ...body, ip }) : pairing.poll({ ...body, ip });
      return { status: 200, body: result, spki: SPKI };
    } catch (error) {
      return { status: error.status || 500, body: { error: error.message, code: error.code }, spki: SPKI };
    }
  };
  return { pairing, audit, issued, phone, tick: (ms) => { clock += ms; } };
}

const shown = (pairing) => pairing.status().request;
const MINUTE = 60_000;
const allow = (pairing, started, profileId = "sam", digits = started.code.slice(-3)) => pairing.decide({ profileId, pairingId: shown(pairing).id, approve: true, digits });
const wrong = (code) => String((Number(code.slice(-3)) + 1) % 1000).padStart(3, "0");

test("a request shows at once, without its code, and the token is for whoever types the last three digits", async () => {
  const notified = [];
  const { pairing, phone, issued, audit, tick } = setup({ notify: (request) => notified.push(request) });
  const started = await beginPairing({ call: phone(), device: "iPhone de Sam" });
  assert.equal(shown(pairing).device, "iPhone de Sam");
  assert.deepEqual(Object.keys(shown(pairing)).sort(), ["device", "expiresAt", "id"], "nothing that says the code");
  assert.deepEqual(notified.map((item) => Object.keys(item).sort()), [["device", "id"]]);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "pending" });
  assert.equal(issued.length, 0, "no token before approval");
  await pairing.decide({ profileId: "sam", pairingId: shown(pairing).id, approve: true, digits: started.code.slice(-3), approver: { session: "web-1", address: "192.168.1.5" } });
  const done = await pollPairing({ call: phone(), pairing: started });
  assert.equal(done.state, "approved");
  assert.equal(done.token, "token-sam");
  assert.deepEqual(issued, [{ profileId: "sam", device: "iPhone de Sam" }]);
  assert.equal("sessionId" in done, false);
  assert.equal((await pollPairing({ call: phone(), pairing: started })).token, "token-sam", "a lost reply can be asked again");
  assert.equal(issued.length, 1, "still a single session");
  assert.deepEqual(await pollPairing({ call: phone("192.168.1.66"), pairing: started }), { state: "expired" }, "never for another address");
  tick(2 * MINUTE + 1);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" }, "gone once the request expires");
  assert.equal(shown(pairing), null);
  const approved = audit.find((item) => item.action === "wifi-pairing.approved");
  assert.deepEqual([approved.profileId, approved.approverSession, approved.approverAddress], ["sam", "web-1", "192.168.1.5"]);
  assert.equal(JSON.stringify(audit).includes(started.code.slice(-3) + '"'), false, "the code is not in the audit log");
});

test("wrong digits get one try: the request is refused and new ones pause", async () => {
  const { pairing, phone, issued, audit } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  const pairingId = shown(pairing).id;
  assert.deepEqual(await allow(pairing, started, "sam", wrong(started.code)), { state: "refused", reason: "wrong-digits" });
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true, digits: started.code.slice(-3) }), { code: "unknown" });
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "refused" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.30"), device: "B" }), { code: "paused" });
  assert.equal(issued.length, 0);
  assert.ok(audit.some((item) => item.action === "wifi-pairing.paused" && item.reason === "wrong-digits" && item.minutes === 10));
});

test("two answers at once: only the first one signs the phone in", async () => {
  const { pairing, phone, issued } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  const pairingId = shown(pairing).id;
  const first = allow(pairing, started);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "pending" }, "not lost while the token is being made");
  await assert.rejects(pairing.decide({ profileId: "kim", pairingId, approve: true, digits: started.code.slice(-3) }), { code: "unknown" });
  await first;
  assert.equal(issued.length, 1);
});

test("a decision is impossible before the phone revealed its nonce", async () => {
  const { pairing } = setup();
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "x", ip: "192.168.1.20" });
  assert.equal(shown(pairing), null, "nothing to show before the code exists");
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true, digits: "000" }), { code: "not-ready" });
});

test("forwarded and loopback requests never reach the protocol", async () => {
  const routes = new Map();
  const { pairing } = setup();
  for (const [allowLoopback, headers, ip, expected] of [[false, {}, "127.0.0.1", "not-lan"], [false, {}, "::1", "not-lan"], [false, {}, "::ffff:127.0.0.1", "not-lan"], [true, {}, "127.0.0.1", "passed"], [false, {}, "192.168.1.9", "passed"], ...["forwarded", "x-forwarded-for", "x-forwarded-proto", "x-real-ip", "via", "cf-connecting-ip"].map((name) => [true, { [name]: "1.2.3.4" }, "192.168.1.9", "forwarded"])]) {
    registerWifiPairingPublicRoutes({ post: (path, guard) => routes.set(path, guard) }, { pairing, address: () => ip, available: () => true, allowLoopback });
    let outcome = "passed";
    routes.get("/api/pairing/start")({ secure: true, headers }, { set() {}, status() { return this; }, json: (body) => { outcome = body.code; } }, () => {});
    assert.equal(outcome, expected, `${ip} ${JSON.stringify(headers)}`);
  }
});

test("replays are refused: the same phone key twice, a second reveal, another address", async () => {
  const { pairing } = setup();
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" });
  await assert.rejects(pairing.reveal({ pairingId, phoneNonce: "A".repeat(43), ip: "192.168.1.99" }), { code: "unknown" }, "bound to the starting address");
  await pairing.reveal({ pairingId, phoneNonce: "A".repeat(43), ip: "192.168.1.20" });
  await assert.rejects(pairing.reveal({ pairingId, phoneNonce: "B".repeat(43), ip: "192.168.1.20" }), { code: "replay" });
  pairing.request = null;
  await assert.rejects(pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" }), { code: "replay" });
});
