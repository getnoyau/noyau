// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { WifiPairing } from "./wifi-pairing.js";
import { isPrivateLanAddress, registerWifiPairingPublicRoutes } from "./wifi-pairing-routes.js";
import { phoneChoices } from "./exposure.js";
import { beginPairing, cancelPairing, pairingWindowOpen, pollPairing } from "../../packages/shared/wifi-pairing-phone.js";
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
const reject = (pairing) => pairing.decide({ profileId: "sam", pairingId: shown(pairing).id, approve: false });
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

test("an approval without digits, as an old page sends it, is rejected and counts for nothing", async () => {
  const { pairing, phone } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  const pairingId = shown(pairing).id;
  for (const digits of [undefined, "", "12", "1234", "abc"]) await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true, digits }), { code: "digits-required" });
  assert.equal(pairing.status().paused, false);
  assert.equal((await allow(pairing, started)).state, "approved");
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

test("one request at a time, and nothing replaces it, the same address included", async () => {
  const { pairing, phone } = setup();
  const first = await beginPairing({ call: phone("192.168.1.20"), device: "A" });
  const { id } = shown(pairing);
  for (const ip of ["192.168.1.21", "192.168.1.20"]) await assert.rejects(beginPairing({ call: phone(ip), device: "B" }), { code: "busy" });
  assert.equal(shown(pairing).id, id);
  assert.equal((await allow(pairing, first)).state, "approved");
});

test("two starts at the same moment do not overwrite each other", async () => {
  const { pairing } = setup();
  const start = async (ip) => pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "x", ip });
  const results = await Promise.allSettled([start("192.168.1.20"), start("192.168.1.21")]);
  assert.deepEqual(results.map((item) => item.status).sort(), ["fulfilled", "rejected"]);
});

test("a pause that starts while a request is being prepared still refuses it", async () => {
  let other = null;
  const { pairing } = setup({ spki: async () => { other?.(); return SPKI; } });
  other = () => { pairing.pausedUntil = 2_000_000; };
  await assert.rejects(pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "x", ip: "192.168.1.20", version: 2 }), { code: "paused" });
  assert.equal(pairing.request, null);
});

test("a request that never reveals is dropped after ten seconds, without a pause", async () => {
  const { pairing, tick } = setup();
  const keys = await generateKeyPair();
  await pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" });
  tick(10_001);
  assert.equal(pairing.ready({ ip: "192.168.1.21" }).open, true);
  assert.equal(pairing.status().paused, false);
});

test("a cancel before the reveal is free; after it, new requests pause", async () => {
  const { pairing, phone } = setup();
  const keys = await generateKeyPair();
  const { pairingId } = await pairing.start({ phoneKey: keys.publicKey, device: "A", ip: "192.168.1.20" });
  assert.deepEqual(pairing.cancel({ pairingId, ip: "192.168.1.20" }), { paused: false });
  const started = await beginPairing({ call: phone(), device: "A" });
  assert.deepEqual(pairing.cancel({ pairingId: started.pairingId, ip: "192.168.1.99" }), { paused: false }, "another address cannot cancel it");
  assert.ok(shown(pairing));
  // Reveal, cancel, immediate new request: refused. A machine in the middle cannot try again for better digits.
  assert.deepEqual(await cancelPairing({ call: phone(), pairing: started }), { paused: true });
  assert.equal(shown(pairing), null);
  for (const ip of ["192.168.1.20", "192.168.1.55"]) await assert.rejects(beginPairing({ call: phone(ip), device: "A" }), { code: "paused" });
  assert.equal(await pairingWindowOpen({ call: phone() }), false);
});

test("the pause doubles at each repeat up to an hour, and starts over after an approval", async () => {
  const { pairing, phone, tick } = setup();
  const minutes = [];
  for (let i = 0; i < 5; i += 1) {
    await beginPairing({ call: phone(`192.168.1.${40 + i}`), device: "A" });
    await reject(pairing);
    let waited = 0;
    while (!pairing.ready({ ip: "192.168.1.90" }).open) { tick(MINUTE); waited += 1; }
    minutes.push(waited);
  }
  assert.deepEqual(minutes, [10, 20, 40, 60, 60]);
  const good = await beginPairing({ call: phone("192.168.1.80"), device: "A" });
  await allow(pairing, good);
  await beginPairing({ call: phone("192.168.1.81"), device: "A" });
  await reject(pairing);
  tick(10 * MINUTE + 1);
  assert.equal(pairing.ready({ ip: "192.168.1.90" }).open, true);
});

test("opening Connect a phone lifts the pause, but not the block on an address refused as not mine", async () => {
  const { pairing, phone, audit } = setup();
  await beginPairing({ call: phone("192.168.1.20"), device: "A" });
  await reject(pairing);
  pairing.resume({ profileId: "sam" });
  await assert.rejects(beginPairing({ call: phone("192.168.1.20"), device: "A" }), { code: "rate-limited" });
  assert.ok(await beginPairing({ call: phone("192.168.1.22"), device: "C" }));
  assert.ok(audit.some((item) => item.action === "wifi-pairing.resumed" && item.profileId === "sam"));
});

test("a mistyped code blocks nothing once the pause is lifted", async () => {
  const { pairing, phone } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  await allow(pairing, started, "sam", wrong(started.code));
  pairing.resume({ profileId: "sam" });
  assert.ok(await beginPairing({ call: phone(), device: "A" }));
});

test("a phone from before version 2 is told to open Connect a phone", async () => {
  const { pairing, phone } = setup();
  await beginPairing({ call: phone(), device: "A" });
  await reject(pairing);
  await assert.rejects(pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "old", ip: "192.168.1.60" }), { code: "no-window", status: 403 });
});

// The integrator's simulation: 40 minutes, a new address every time, as fast as the server takes requests.
for (const [what, answer] of [["denied", (pairing) => reject(pairing)], ["ignored", null]]) test(`40 minutes of requests from changing addresses, each ${what}: at most three popups`, async () => {
  const { pairing, phone, tick } = setup();
  let popups = 0;
  let address = 0;
  for (let second = 0; second < 40 * 60; second += 5) {
    const ip = `10.0.${Math.floor(address / 250)}.${(address % 250) + 1}`;
    address += 1;
    const seen = shown(pairing);
    if (!seen) {
      try { await beginPairing({ call: phone(ip), device: "intruder" }); popups += 1; if (answer) await answer(pairing); } catch (error) { assert.ok(["paused", "busy"].includes(error.code), error.code); }
    }
    tick(5000);
  }
  assert.ok(popups >= 1 && popups <= 3, `${popups} popups`);
});

test("requests expire after two minutes, and an ignored one pauses new ones", async () => {
  const { pairing, phone, tick, audit } = setup();
  const started = await beginPairing({ call: phone(), device: "A" });
  const pairingId = shown(pairing).id;
  tick(2 * MINUTE + 1);
  assert.equal(shown(pairing), null);
  assert.deepEqual(await pollPairing({ call: phone(), pairing: started }), { state: "expired" });
  await assert.rejects(pairing.decide({ profileId: "sam", pairingId, approve: true, digits: "000" }), { code: "unknown" });
  assert.ok(audit.some((item) => item.action === "wifi-pairing.expired"));
  assert.equal(pairing.status().paused, true);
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

test("rate limits per address and for the whole server", async () => {
  const { pairing } = setup({ perIpLimit: 2, globalLimit: 3 });
  const attempt = async (ip) => pairing.start({ phoneKey: (await generateKeyPair()).publicKey, device: "x", ip }).then(() => "accepted", (error) => error.code);
  const free = () => { pairing.request = null; };
  assert.equal(await attempt("10.0.0.1"), "accepted");
  free();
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
  const started = await beginPairing({ call: phone(), device: "A" });
  assert.equal(await pairingWindowOpen({ call: phone("192.168.1.21") }), false, "busy while a request is pending");
  await allow(pairing, started);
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

test("a start that is never revealed leaves a trace of the address and port it reached, and no secret", async () => {
  const { pairing, audit, tick } = setup();
  const { publicKey } = await generateKeyPair();
  await pairing.start({ phoneKey: publicKey, device: "Pixel", ip: "192.168.50.20", local: { address: "192.168.50.11", port: 4243 } });
  tick(11_000);
  assert.equal(shown(pairing), null);
  assert.deepEqual(audit.filter((item) => item.action === "wifi-pairing.expired"), [{ action: "wifi-pairing.expired", device: "Pixel", ip: "192.168.50.20", stage: "no-reveal", localAddress: "192.168.50.11", port: 4243 }]);
  assert.equal(audit.some((item) => item.action === "wifi-pairing.paused"), false);
});
