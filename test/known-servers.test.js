// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { forgetServer, knownServer, knownServers, rememberServer, switchServerSession } from "../apps/web/src/known-servers.js";
import { addressFromInput, probeNoyau, validateNativeServer } from "../apps/web/src/native-connection.js";
import { certificateProblem, createNativePairing } from "../apps/web/src/wifi-pairing-native.js";

const PIN = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";
const OTHER = `${"A".repeat(43)}=`;
const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key) }; };
const measuring = (spki) => createNativePairing({ probe: async () => { if (!spki) throw new Error("unreachable"); return { spki }; } });

test("an address typed without a scheme means HTTPS, VPN addresses included", () => {
  assert.equal(validateNativeServer(addressFromInput(" 10.8.0.4:4242 ")), "https://10.8.0.4:4242");
  assert.equal(validateNativeServer(addressFromInput("https://home.example")), "https://home.example");
  assert.throws(() => validateNativeServer(addressFromInput("http://10.8.0.4:4242")));
});

test("a typed address without a pin is reported as not verified, a changed key as changed, never accepted", async () => {
  const origin = "https://10.8.0.4:4242";
  assert.equal(await certificateProblem({ origin, pin: null, pairing: measuring(PIN) }), "unknown");
  assert.equal(await certificateProblem({ origin, pin: PIN, pairing: measuring(OTHER) }), "changed");
  assert.equal(await certificateProblem({ origin, pin: PIN, pairing: measuring(PIN) }), null, "the pinned key: the failure is elsewhere");
  assert.equal(await certificateProblem({ origin, pin: null, pairing: measuring(null) }), null, "nothing answers");
  assert.equal(await certificateProblem({ origin: "https://noyau.example.com", pin: null, pairing: measuring(PIN) }), null, "only private addresses can be probed");
  const pairing = createNativePairing({ probe: async () => ({ spki: OTHER }), pin: async () => { throw new Error("must not pin"); } });
  await assert.rejects(pairing.pinScanned(origin, PIN), "a QR code for another key pins nothing");
});

test("an answer that is not Noyau's is not mistaken for a certificate problem", async () => {
  await assert.rejects(probeNoyau("https://10.8.0.4:4242", { fetcher: async () => Response.json({}) }), (error) => error.answered === true);
  await assert.rejects(probeNoyau("https://10.8.0.4:4242", { fetcher: async () => { throw new TypeError("TLS"); } }), (error) => !error.answered);
});

test("switching servers never carries a session to the other one, and coming back restores it", () => {
  const storage = memory();
  const home = "https://home.example:4242"; const laptop = "https://10.8.0.4:4242";
  storage.setItem("noyau:token", "home-token"); storage.setItem("token", "home-token"); storage.setItem("noyau:profile", "sam");
  switchServerSession(home, laptop, storage);
  assert.equal(storage.getItem("noyau:token"), null);
  assert.equal(storage.getItem("token"), null);
  assert.equal(storage.getItem("noyau:profile"), null);
  storage.setItem("noyau:token", "laptop-token");
  switchServerSession(laptop, home, storage);
  assert.equal(storage.getItem("noyau:token"), "home-token");
  assert.equal(storage.getItem("noyau:profile"), "sam");
  switchServerSession(home, home, storage);
  assert.equal(storage.getItem("noyau:token"), "home-token");
  switchServerSession(home, laptop, storage);
  assert.equal(storage.getItem("noyau:token"), "laptop-token");
  forgetServer(home, storage);
  switchServerSession(laptop, home, storage);
  assert.equal(storage.getItem("noyau:token"), null, "a forgotten server's session is gone");
});

test("known servers keep their name and pin, the latest first, ten at most", () => {
  const storage = memory();
  rememberServer("https://192.168.1.8:4243", { name: "Bureau", pin: PIN }, storage);
  rememberServer("https://192.168.1.8:4243", {}, storage);
  assert.deepEqual(knownServer("https://192.168.1.8:4243", storage), { origin: "https://192.168.1.8:4243", name: "Bureau", pin: PIN });
  for (let index = 0; index < 12; index += 1) rememberServer(`https://10.0.0.${index}:4242`, {}, storage);
  assert.equal(knownServers(storage).length, 10);
  assert.equal(knownServers(storage)[0].name, "10.0.0.11");
});
