// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { forgetServer, switchServerSession } from "../apps/web/src/known-servers.js";
import { certificateProblem, createNativePairing } from "../apps/web/src/wifi-pairing-native.js";

const PIN = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";
const OTHER = `${"A".repeat(43)}=`;
const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key) }; };
const measuring = (spki) => createNativePairing({ probe: async () => { if (!spki) throw new Error("unreachable"); return { spki }; } });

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
