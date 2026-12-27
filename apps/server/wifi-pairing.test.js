// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { WifiPairing } from "./wifi-pairing.js";
import { isPrivateLanAddress } from "./wifi-pairing-routes.js";
import { phoneChoices } from "./exposure.js";
import { beginPairing, pairingWindowOpen, pollPairing } from "../../packages/shared/wifi-pairing-phone.js";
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
      const result = path.endsWith("/ready") ? pairing.ready({ ip }) : path.endsWith("/start") ? await pairing.start({ ...body, ip }) : path.endsWith("/reveal") ? await pairing.reveal({ ...body, ip }) : pairing.poll({ ...body, ip });
      return { status: 200, body: result, spki: SPKI };
    } catch (error) {
      return { status: error.status || 500, body: { error: error.message, code: error.code }, spki: SPKI };
    }
  };
  return { pairing, audit, issued, phone, tick: (ms) => { clock += ms; } };
}

const shown = (pairing) => pairing.status().request;

test("a request shows at once, and the token is for whoever allows it", async () => {
  const notified = [];
  const { pairing, phone, issued, audit } = setup({ notify: (request) => notified.push(request.device) });
  const started = await beginPairing({ call: phone(), device: "iPhone de Sam" });
  assert.equal(shown(pairing).code, started.code, "same code on both sides");
  assert.equal(shown(pairing).device, "iPhone de Sam");
  assert.deepEqual(notified, ["iPhone de Sam"]);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "pending" });
  assert.equal(issued.length, 0, "no token before approval");
  await pairing.decide({ profileId: "sam", pairingId: shown(pairing).id, approve: true });
  const done = await pollPairing({ call: phone(), pairing: started });
  assert.equal(done.state, "approved");
  assert.equal(done.token, "token-sam");
  assert.deepEqual(issued, [{ profileId: "sam", device: "iPhone de Sam" }]);
  assert.equal("sessionId" in done, false);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" }, "the token leaves only once");
  assert.equal(shown(pairing), null);
  assert.ok(audit.some((item) => item.action === "wifi-pairing.approved" && item.profileId === "sam"));
});

test("two answers at once: only the first one signs the phone in", async () => {
  const { pairing, phone, issued } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  const pairingId = shown(pairing).id;
  const first = pairing.decide({ profileId: "sam", pairingId, approve: true });
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "pending" }, "not lost while the token is being made");
  await assert.rejects(pairing.decide({ profileId: "kim", pairingId, approve: true }), { code: "unknown" });
  await first;
  assert.equal(issued.length, 1);
});

test("a decision is impossible before the phone revealed its nonce", async () => {
  const { pairing } = setup();
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "x", ip: "192.168.1.20" });
  assert.equal(shown(pairing), null, "nothing to show before the code exists");
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true }), { code: "not-ready" });
});

test("one request at a time; the same phone may ask again and replaces its own", async () => {
  const { pairing, phone } = setup();
  await beginPairing({ call: phone("192.168.1.20"), device: "A" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.21"), device: "B" }), { code: "busy" });
  const first = shown(pairing).id;
  const again = await beginPairing({ call: phone("192.168.1.20"), device: "A" });
  assert.equal(shown(pairing).code, again.code);
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId: first, approve: true }), { code: "unknown" }, "a stale popup cannot allow the new request");
});

test("a refusal blocks that address for ten minutes and keeps everyone quiet for one", async () => {
  const { pairing, phone, tick } = setup();
  const first = await beginPairing({ call: phone("192.168.1.20"), device: "A" });
  await pairing.decide({ profileId: "sam", pairingId: shown(pairing).id, approve: false });
  assert.deepEqual(await pollPairing({ call: phone("192.168.1.20"), pairing: first }), { state: "refused" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.20"), device: "A" }), { code: "rate-limited" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.22"), device: "C" }), { code: "busy" });
  assert.equal(await pairingWindowOpen({ call: phone("192.168.1.22") }), false);
  tick(61_000);
  assert.ok(await beginPairing({ call: phone("192.168.1.22"), device: "C" }));
});

test("requests expire after two minutes", async () => {
  const { pairing, phone, tick, audit } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  const pairingId = shown(pairing).id;
  tick(2 * 60 * 1000 + 1);
  assert.equal(shown(pairing), null);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" });
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true }), { code: "unknown" });
  assert.ok(audit.some((item) => item.action === "wifi-pairing.expired"));
});

test("replays are refused: the same phone key twice, a second reveal, another address", async () => {
  const { pairing } = setup();
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" });
  await assert.rejects(pairing.reveal({ pairingId, phoneNonce: "A".repeat(43), ip: "192.168.1.99" }), { code: "unknown" }, "bound to the starting address");
  await pairing.reveal({ pairingId, phoneNonce: "A".repeat(43), ip: "192.168.1.20" });
  await assert.rejects(pairing.reveal({ pairingId, phoneNonce: "B".repeat(43), ip: "192.168.1.20" }), { code: "replay" });
  await assert.rejects(pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" }), { code: "replay" });
});

test("rate limits per address and for the whole server", async () => {
  const { pairing } = setup({ perIpLimit: 2, globalLimit: 3 });
  const attempt = async (ip) => pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "x", ip }).then(() => "accepted", (error) => error.code);
  assert.equal(await attempt("10.0.0.1"), "accepted");
  assert.equal(await attempt("10.0.0.1"), "accepted");
  assert.equal(await attempt("10.0.0.1"), "rate-limited");
  assert.equal(await attempt("10.0.0.2"), "busy");
  assert.equal(await attempt("10.0.0.3"), "rate-limited", "global ceiling");
});

test("an admin switch disables pairing for everyone", async () => {
  const { pairing, phone } = setup({ enabled: () => false });
  await assert.rejects(beginPairing({ call: phone(), device: "A" }), { code: "pairing-disabled" });
  assert.equal(pairing.status().enabled, false);
});

test("device names are cleaned", async () => {
  const { pairing, phone } = setup();
  await beginPairing({ call: phone(), device: "<b>Pixel\n\n8</b>" + "x".repeat(100) });
  const device = pairing.status().request.device;
  assert.equal(device.includes("<"), false);
  assert.ok(device.length <= 60);
});

test("a waiting phone learns when the other request is over, without spending its start attempts", async () => {
  const { pairing, phone } = setup({ perIpLimit: 2 });
  for (let i = 0; i < 5; i += 1) assert.equal(await pairingWindowOpen({ call: phone() }), true);
  assert.ok((await beginPairing({ call: phone(), device: "A" })).code);
  assert.equal(await pairingWindowOpen({ call: phone("192.168.1.21") }), false, "busy while a request is pending");
  await pairing.decide({ profileId: "sam", pairingId: pairing.status().request.id, approve: true });
  assert.equal(await pairingWindowOpen({ call: phone("192.168.1.21") }), true);
});

test("ready checks are rate limited per address and follow the admin switch", async () => {
  let on = true;
  const { pairing, phone, tick } = setup({ enabled: () => on });
  for (let i = 0; i < 60; i += 1) pairing.ready({ ip: "10.0.0.9" });
  assert.throws(() => pairing.ready({ ip: "10.0.0.9" }), { code: "rate-limited", status: 429 });
  assert.equal(pairing.ready({ ip: "10.0.0.10" }).open, true, "other addresses unaffected");
  tick(61_000);
  assert.equal(pairing.ready({ ip: "10.0.0.9" }).open, true, "budget refills after a minute");
  on = false;
  await assert.rejects(pairingWindowOpen({ call: phone() }), { code: "pairing-disabled", status: 403 });
});

test("a VPN address counts as the private network, and can be chosen for the QR code", () => {
  assert.equal(isPrivateLanAddress("10.8.0.4"), true);
  assert.equal(isPrivateLanAddress("::ffff:10.8.0.4"), true);
  assert.equal(isPrivateLanAddress("100.101.102.103"), false, "shared overlay ranges stay out");
  const choices = phoneChoices({ url: "https://192.168.1.8:4243", lan: ["192.168.1.8", "10.8.0.4"], vpn: ["10.8.0.4", "100.64.0.2"], securePort: 4243 });
  assert.deepEqual(choices, [{ url: "https://192.168.1.8:4243", kind: "lan" }, { url: "https://10.8.0.4:4243", kind: "vpn" }]);
  assert.deepEqual(phoneChoices({ url: "https://192.168.1.8:4243", lan: ["192.168.1.8"], vpn: [], securePort: 4243 }), [], "nothing to choose without a VPN");
});
