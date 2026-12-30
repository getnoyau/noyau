// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createInternetCheck, defaultGateway, visitorAddress } from "./request-origin.js";

const interfaces = () => ({ en0: [{ address: "2a01:e0a:1:2::10", family: "IPv6", internal: false }, { address: "fe80::1", family: "IPv6", internal: false }] });
const check = (settings = {}) => createInternetCheck({ isRelayed: () => false, gateway: null, interfaces, ...settings });
const from = (remoteAddress, headers = {}, httpVersion = "1.1") => ({ socket: { remoteAddress }, headers, httpVersion });

test("home: this computer, the local network, VPN and the same IPv6 network", () => {
  const isInternet = check();
  for (const address of ["127.0.0.1", "::1", "::ffff:192.168.1.20", "10.8.0.4", "100.101.2.3", "fd7a:115c:a1e0::5", "2a01:e0a:1:2:aaaa::7", "2a01:e0a:1:2::7"]) assert.equal(isInternet(from(address)), false, address);
  for (const address of ["203.0.113.9", "2a01:e0a:1:3::7", "", undefined, "unknown"]) assert.equal(isInternet(from(address)), true, String(address));
});

test("a forged x-forwarded-for never makes a visitor local", () => {
  const isInternet = check({ exposure: "proxy", behindProxy: true, trusts: (address) => address === "127.0.0.1" });
  const via = (value, extra = {}) => isInternet(from("127.0.0.1", { "x-forwarded-for": value, ...extra }));
  assert.equal(via("192.168.1.20"), false, "a phone at home through the proxy");
  assert.equal(via("192.168.1.20, 203.0.113.9"), true, "the proxy adds the real visitor after the forged entry");
  assert.equal(via("203.0.113.9, 172.18.0.5"), true, "tunnel container in front of the proxy");
  assert.equal(via("garbage"), true);
  assert.equal(via("192.168.1.20", { "cf-connecting-ip": "203.0.113.9" }), true);
  assert.equal(check()(from("203.0.113.9", { "x-forwarded-for": "127.0.0.1" })), true, "sent straight to an open port");
});

test("a proxy that hides the visitor counts as the Internet", () => {
  const isInternet = check({ exposure: "proxy", behindProxy: true, trusts: () => true });
  assert.equal(isInternet(from("127.0.0.1", { "x-forwarded-proto": "https" })), true);
  assert.equal(isInternet(from("172.18.0.5")), true, "proxy on another container, no visitor named");
  assert.equal(isInternet(from("127.0.0.1", {}, "1.0")), true, "nginx with default settings");
  assert.equal(isInternet(from("127.0.0.1")), false, "the computer itself");
});

test("Tailscale Serve is home, Funnel and undeclared tunnels are the Internet", () => {
  const isInternet = check();
  assert.equal(isInternet(from("127.0.0.1", { "x-forwarded-for": "100.101.2.3", "x-forwarded-proto": "https" })), false);
  assert.equal(isInternet(from("127.0.0.1", { "x-forwarded-for": "100.101.2.3", "tailscale-funnel-request": "?1" })), true);
  assert.equal(isInternet(from("127.0.0.1", { "x-forwarded-for": "203.0.113.9" })), true);
});

test("the tunnel, and a gateway that stands for every visitor", () => {
  assert.equal(check({ isRelayed: () => true })(from("127.0.0.1")), true);
  assert.equal(check({ exposure: "direct", gateway: "172.17.0.1" })(from("172.17.0.1")), true);
  assert.equal(check({ exposure: "local", gateway: "192.168.1.1" })(from("192.168.1.1")), false);
  assert.equal(defaultGateway(() => "Iface\tDestination\tGateway\neth0\t00000000\t010011AC\t0003\n"), "172.17.0.1");
  assert.equal(defaultGateway(() => { throw new Error("no such file"); }), null);
});

test("the address shown is the visitor's, not the local proxy's", () => {
  assert.equal(visitorAddress(from("127.0.0.1", { "x-forwarded-for": "192.168.1.2, 203.0.113.9, 127.0.0.1" }), "127.0.0.1"), "203.0.113.9");
  assert.equal(visitorAddress(from("127.0.0.1"), "127.0.0.1"), "127.0.0.1");
  assert.equal(visitorAddress(from("203.0.113.9", { "x-forwarded-for": "198.51.100.1" }), "203.0.113.9"), "203.0.113.9");
});
