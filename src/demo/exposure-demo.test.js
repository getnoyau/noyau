// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createExposureDemo } from "./exposure-demo.js";
import { createDemoRouter } from "./demo-mode.js";

test("démo exposition : vue complète, commandes du domaine, changement de mode et vérification", () => {
  const route = createExposureDemo();
  const view = route("GET", "/api/exposure");
  assert.equal(view.mode, "local");
  assert.equal(view.phone.url, "https://192.168.1.50:4243");
  assert.equal(view.phone.nativeProblem, null);
  assert.ok(view.security.length && view.commands.cloudflaredQuick.includes("127.0.0.1:4242"));
  assert.match(route("GET", "/api/exposure?domain=noyau.example.com").commands.cloudflaredNamed.join("\n"), /route dns noyau noyau\.example\.com/);
  assert.throws(() => route("PUT", "/api/exposure", { mode: "tunnel" }), (error) => error.status === 400);
  const tunnel = route("PUT", "/api/exposure", { mode: "tunnel", publicUrl: "https://noyau.example.com" });
  assert.equal(tunnel.mode, "tunnel");
  assert.equal(tunnel.config.behindProxy, true);
  assert.equal(tunnel.phone.url, "https://noyau.example.com");
  assert.ok(tunnel.security.some((item) => item.id === "access"));
  const check = route("POST", "/api/exposure/check", {});
  assert.equal(check.ok, true);
  assert.equal(check.url, "https://noyau.example.com");
  assert.ok(check.checks.some((item) => item.id === "proxy" && item.label === "En-têtes proxy"));
  assert.equal(route("GET", "/api/autre"), undefined);
});

test("démo exposition : le routeur de démo répond comme le serveur (VPN, même machine que l'assistant)", () => {
  const route = createDemoRouter();
  const view = route("GET", "/api/exposure");
  assert.equal(view.mode, "vpn");
  // VPN mode: the phone is pointed at the VPN address (ZeroTier here), the LAN stays the assistant's.
  assert.equal(view.phone.url, "https://10.147.17.4:4443");
  assert.deepEqual(view.lan, ["192.168.1.42"]);
  assert.deepEqual(view.vpn.addresses, [{ address: "10.147.17.4", kind: "zerotier" }]);
});
