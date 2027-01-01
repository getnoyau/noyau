// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createNativePairing, normalizeServers, pinFromScan } from "../apps/web/src/wifi-pairing-native.js";
import { tr } from "../apps/web/src/i18n.js";

const PIN = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";

test("Bonjour answers only lead to private IPv4 addresses, one entry per server", () => {
  const servers = normalizeServers([
    { name: "Bureau", id: "abcdef012345", host: "192.168.1.8", port: 4243 },
    { name: "Bureau", id: "abcdef012345", host: "10.0.0.8", port: 4243 },
    { name: "Atelier\u0007", id: "bad id", host: "10.1.2.3", port: 4243 },
    { name: "Public", id: "0123456789ab", host: "8.8.8.8", port: 443 },
    { name: "Nom", id: "0123456789ac", host: "evil.example", port: 443 },
    { name: "Port", id: "0123456789ad", host: "192.168.1.9", port: 70000 },
  ]);
  assert.deepEqual(servers, [
    { id: "10.1.2.3:4243", name: "Atelier", origin: "https://10.1.2.3:4243" },
    { id: "abcdef012345", name: "Bureau", origin: "https://192.168.1.8:4243", others: ["https://10.0.0.8:4243"] },
  ]);
  assert.deepEqual(normalizeServers(null), []);
});

test("the LAN QR code may carry the key pin, anything else is ignored", () => {
  assert.equal(pinFromScan(`https://192.168.1.8:4243/?pin=${encodeURIComponent(PIN)}`), PIN);
  assert.equal(pinFromScan("https://192.168.1.8:4243/?pin=short"), null);
  assert.equal(pinFromScan("https://192.168.1.8:4243/"), null);
  assert.equal(pinFromScan("not a url"), null);
});

test("the transport parses JSON and keeps the natively measured key; QR pins must match the measured key", async () => {
  const calls = [];
  const native = {
    post: async (options) => { calls.push(["post", options]); return { status: 403, body: "{\"code\":\"no-window\"}", spki: PIN }; },
    probe: async () => ({ spki: PIN }),
    pin: async (options) => { calls.push(["pin", options]); },
    info: async () => ({ device: "Pixel 9" }),
    browse: async () => ({ servers: [{ name: "Bureau", host: "192.168.1.8", port: 4243 }] }),
  };
  const pairing = createNativePairing(native);
  assert.deepEqual(await pairing.transport("https://192.168.1.8:4243")("/api/pairing/start", { a: 1 }), { status: 403, body: { code: "no-window" }, spki: PIN });
  assert.deepEqual(calls[0], ["post", { url: "https://192.168.1.8:4243/api/pairing/start", body: "{\"a\":1}" }]);
  assert.equal(await pairing.device(), "Pixel 9");
  assert.equal((await pairing.discover())[0].origin, "https://192.168.1.8:4243");
  await pairing.pinScanned("https://192.168.1.8:4243", PIN);
  assert.deepEqual(calls.at(-1), ["pin", { origin: "https://192.168.1.8:4243", spki: PIN }]);
  await assert.rejects(pairing.pinScanned("https://192.168.1.8:4243", "A".repeat(43) + "="), { message: tr("misc.serverCertificateDoesNotMatch") });
  assert.equal(calls.filter(([kind]) => kind === "pin").length, 1, "a mismatching QR pin is never stored");
});
