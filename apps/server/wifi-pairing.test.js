// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { WifiPairing } from "./wifi-pairing.js";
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

test("no window open: the phone is refused and nobody is asked", async () => {
  const { pairing, phone, audit } = setup();
  await assert.rejects(beginPairing({ call: phone(), device: "Pixel" }), { code: "no-window", status: 403 });
  assert.equal(pairing.status("sam").request, null);
  assert.equal(pairing.status("alex").request, null);
  assert.ok(audit.some((item) => item.action === "wifi-pairing.refused" && item.reason === "no-window"));
});

test("a non-admin opens a window, sees the same code, approves, and the token is for their profile only", async () => {
  const { pairing, phone, issued, audit } = setup();
  pairing.openWindow({ profileId: "sam", sessionId: "sess-sam" });
  const started = await beginPairing({ call: phone(), device: "iPhone de Sam" });
  const shown = pairing.status("sam");
  assert.equal(shown.request.code, started.code, "same code on both sides");
  assert.equal(shown.request.device, "iPhone de Sam");
  assert.equal(pairing.status("alex").request, null, "another account never sees the request");
  assert.equal(pairing.status("alex").busy, true);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "pending" });
  assert.equal(issued.length, 0, "no token before approval");
  await assert.rejects(pairing.decide({ profileId: "alex", pairingId: shown.request.id, approve: true }), { code: "unknown" }, "another profile cannot approve");
  await pairing.decide({ profileId: "sam", pairingId: shown.request.id, approve: true });
  const done = await pollPairing({ call: phone(), pairing: started });
  assert.equal(done.state, "approved");
  assert.equal(done.token, "token-sam");
  assert.deepEqual(issued, [{ profileId: "sam", device: "iPhone de Sam" }]);
  assert.equal("sessionId" in done, false);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" }, "the token leaves only once");
  assert.equal(pairing.status("sam").window, null, "the window closes after one phone");
  assert.ok(audit.some((item) => item.action === "wifi-pairing.approved" && item.profileId === "sam"));
});

test("a second account cannot open a window while one is open", () => {
  const { pairing, tick } = setup();
  pairing.openWindow({ profileId: "sam" });
  assert.throws(() => pairing.openWindow({ profileId: "kim" }), { code: "window-busy" });
  tick(2 * 60 * 1000 + 1);
  assert.ok(pairing.openWindow({ profileId: "kim" }).window);
});

test("a decision is impossible before the phone revealed its nonce", async () => {
  const { pairing, phone } = setup();
  pairing.openWindow({ profileId: "sam" });
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "x", ip: "192.168.1.20" });
  assert.equal(pairing.status("sam").request.code, null);
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true }), { code: "not-ready" });
  assert.ok(phone);
});

test("only one pending request; a refusal blocks that address and closes the window", async () => {
  const { pairing, phone } = setup();
  pairing.openWindow({ profileId: "sam" });
  const first = await beginPairing({ call: phone("192.168.1.20"), device: "A" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.21"), device: "B" }), { code: "busy" });
  await pairing.decide({ profileId: "sam", pairingId: pairing.status("sam").request.id, approve: false });
  assert.deepEqual(await pollPairing({ call: phone("192.168.1.20"), pairing: first }), { state: "refused" });
  pairing.openWindow({ profileId: "sam" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.20"), device: "A" }), { code: "rate-limited" });
  assert.ok(await beginPairing({ call: phone("192.168.1.22"), device: "C" }));
});

test("requests expire after two minutes", async () => {
  const { pairing, phone, tick, audit } = setup();
  pairing.openWindow({ profileId: "sam" });
  const started = await beginPairing({ call: phone(), device: "A" });
  tick(2 * 60 * 1000 + 1);
  assert.equal(pairing.status("sam").request, null);
  assert.equal(pairing.status("sam").window, null);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" });
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId: started.pairingId, approve: true }), { code: "unknown" });
  assert.ok(audit.some((item) => item.action === "wifi-pairing.expired"));
});

test("replays are refused: the same phone key twice, a second reveal, another address", async () => {
  const { pairing } = setup();
  pairing.openWindow({ profileId: "sam" });
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" });
  await assert.rejects(pairing.reveal({ pairingId, phoneNonce: "A".repeat(43), ip: "192.168.1.99" }), { code: "unknown" }, "bound to the starting address");
  await pairing.reveal({ pairingId, phoneNonce: "A".repeat(43), ip: "192.168.1.20" });
  await assert.rejects(pairing.reveal({ pairingId, phoneNonce: "B".repeat(43), ip: "192.168.1.20" }), { code: "replay" });
  pairing.closeWindow({ profileId: "sam" });
  pairing.openWindow({ profileId: "sam" });
  await assert.rejects(pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" }), { code: "replay" });
});

test("rate limits per address and for the whole server", async () => {
  const { pairing } = setup({ perIpLimit: 2, globalLimit: 3 });
  const attempt = async (ip) => pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "x", ip }).catch((error) => error.code);
  assert.equal(await attempt("10.0.0.1"), "no-window");
  assert.equal(await attempt("10.0.0.1"), "no-window");
  assert.equal(await attempt("10.0.0.1"), "rate-limited");
  assert.equal(await attempt("10.0.0.2"), "no-window");
  assert.equal(await attempt("10.0.0.3"), "rate-limited", "global ceiling");
});

test("an admin switch disables pairing for everyone", async () => {
  let on = false;
  const { pairing, phone } = setup({ enabled: () => on });
  assert.throws(() => pairing.openWindow({ profileId: "sam" }), { code: "pairing-disabled" });
  on = true;
  pairing.openWindow({ profileId: "sam" });
  on = false;
  await assert.rejects(beginPairing({ call: phone(), device: "A" }), { code: "pairing-disabled" });
});

test("closing the window drops the pending request", async () => {
  const { pairing, phone } = setup();
  pairing.openWindow({ profileId: "sam" });
  const started = await beginPairing({ call: phone(), device: "A" });
  pairing.closeWindow({ profileId: "kim" });
  assert.ok(pairing.status("sam").request, "another profile cannot close it");
  pairing.closeWindow({ profileId: "sam" });
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" });
});

test("device names are cleaned", async () => {
  const { pairing } = setup();
  pairing.openWindow({ profileId: "sam" });
  await pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "<b>Pixel\n\n8</b>" + "x".repeat(100), ip: "10.0.0.1" });
  const device = pairing.status("sam").request.device;
  assert.equal(device.includes("<"), false);
  assert.ok(device.length <= 60);
});

test("a waiting phone learns when a window opens, without spending its start attempts", async () => {
  const { pairing, phone } = setup({ perIpLimit: 2 });
  for (let i = 0; i < 5; i += 1) assert.equal(await pairingWindowOpen({ call: phone() }), false);
  pairing.openWindow({ profileId: "sam" });
  assert.equal(await pairingWindowOpen({ call: phone() }), true);
  const started = await beginPairing({ call: phone(), device: "A" });
  assert.ok(started.code, "start still allowed after many ready checks");
  assert.equal(await pairingWindowOpen({ call: phone("192.168.1.21") }), false, "busy while a request is pending");
  pairing.closeWindow({ profileId: "sam" });
  assert.equal(await pairingWindowOpen({ call: phone() }), false);
});

test("ready checks are rate limited per address and follow the admin switch", async () => {
  let on = true;
  const { pairing, phone, tick } = setup({ enabled: () => on });
  for (let i = 0; i < 60; i += 1) pairing.ready({ ip: "10.0.0.9" });
  assert.throws(() => pairing.ready({ ip: "10.0.0.9" }), { code: "rate-limited", status: 429 });
  assert.equal(pairing.ready({ ip: "10.0.0.10" }).open, false, "other addresses unaffected");
  tick(61_000);
  assert.equal(pairing.ready({ ip: "10.0.0.9" }).open, false, "budget refills after a minute");
  on = false;
  await assert.rejects(pairingWindowOpen({ call: phone() }), { code: "pairing-disabled", status: 403 });
});
