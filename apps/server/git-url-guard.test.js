// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { assertPublicHost, isPrivateAddress, normalizeServerUrl, guardedFetch, publicPageStatus } from "./git-url-guard.js";

test("internal addresses are recognised, including IPv4-mapped IPv6", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "224.0.0.1"]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ["140.82.112.3", "2606:4700::6810:84e5", "::ffff:8.8.8.8"]) assert.equal(isPrivateAddress(address), false, address);
  assert.equal(isPrivateAddress("not-an-ip"), true);
});

test("server URLs must be https, without credentials, query or fragment", () => {
  assert.equal(normalizeServerUrl("https://gitlab.example.com/"), "https://gitlab.example.com");
  assert.equal(normalizeServerUrl(" https://example.com/gitlab/ "), "https://example.com/gitlab");
  assert.throws(() => normalizeServerUrl("http://gitlab.example.com"), /https/);
  assert.throws(() => normalizeServerUrl("ftp://gitlab.example.com"), /https/);
  assert.throws(() => normalizeServerUrl("https://user:pw@gitlab.example.com"), /token/i);
  assert.throws(() => normalizeServerUrl("https://gitlab.example.com/?x=1"), /query parameters/);
  assert.throws(() => normalizeServerUrl("https://gitlab.example.com/#a"), /query parameters/);
  assert.throws(() => normalizeServerUrl("https://gitlab.example.com/a%2f..%2fb"), /path/);
  assert.throws(() => normalizeServerUrl("javascript:alert(1)"), /https/);
  assert.throws(() => normalizeServerUrl(""), /Invalid/);
});

test("plain http is only for a loopback server, and only when private hosts are allowed", () => {
  assert.throws(() => normalizeServerUrl("http://localhost:8080"), /https/);
  assert.equal(normalizeServerUrl("http://localhost:8080", { allowPrivate: true }), "http://localhost:8080");
  assert.equal(normalizeServerUrl("http://127.0.0.1:8080", { allowPrivate: true }), "http://127.0.0.1:8080");
  assert.throws(() => normalizeServerUrl("http://gitlab.example.com", { allowPrivate: true }), /https/);
});

test("hosts resolving to an internal address are refused unless allowed", async () => {
  const lookup = (answers) => async () => answers.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  await assertPublicHost("gitlab.example.com", { lookup: lookup(["140.82.112.3"]) });
  await assert.rejects(assertPublicHost("evil.example.com", { lookup: lookup(["140.82.112.3", "10.0.0.5"]) }), (error) => error.statusCode === 403);
  await assert.rejects(assertPublicHost("metadata.example.com", { lookup: lookup(["169.254.169.254"]) }), (error) => error.statusCode === 403);
  await assert.rejects(assertPublicHost("localhost", { lookup: lookup(["140.82.112.3"]) }), (error) => error.statusCode === 403);
  await assert.rejects(assertPublicHost("127.0.0.1"), (error) => error.statusCode === 403);
  await assert.rejects(assertPublicHost("[::1]"), (error) => error.statusCode === 403);
  await assert.rejects(assertPublicHost("nowhere.example.com", { lookup: async () => { throw new Error("ENOTFOUND"); } }), (error) => error.statusCode === 502);
  await assertPublicHost("10.0.0.5", { allowPrivate: true });
});

test("guardedFetch connects to the address it checked, so DNS rebinding cannot reach the local network", async () => {
  const answers = [[{ address: "93.184.216.34", family: 4 }], [{ address: "127.0.0.1", family: 4 }]];
  const lookup = async () => answers.shift();
  const calls = [];
  const request = async (url, options) => { calls.push({ host: url.hostname, ...options }); return new Response("{}", { status: 200 }); };
  const response = await guardedFetch("https://gitlab.example.com/api/v4/user", { method: "GET", headers: { "private-token": "t" } }, { lookup, request });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].address, "93.184.216.34", "the pinned address is the checked one");
  assert.equal(calls[0].host, "gitlab.example.com", "TLS still checks the host name");
  await assert.rejects(guardedFetch("https://gitlab.example.com/api/v4/user", {}, { lookup, request }), { statusCode: 403 });
  assert.equal(calls.length, 1, "a private answer sends nothing");
});

test("publicPageStatus checks every redirect, asks http over https and pins the address", async () => {
  const lookup = async (host) => [{ address: { "shop.example": "93.184.216.34", "www.shop.example": "93.184.216.35", "inside.example": "192.168.1.20" }[host], family: 4 }];
  const asked = [];
  const answers = { "https://shop.example/": [301, "https://www.shop.example/home"], "https://www.shop.example/home": [200], "https://shop.example/in": [302, "http://inside.example/admin"], "https://shop.example/loop": [302, "/loop"] };
  const request = async (url, { address, method }) => {
    asked.push([url.href, address, method]);
    const [status, location] = answers[url.href];
    return new Response(null, { status, headers: location ? { location } : {} });
  };
  assert.equal(await publicPageStatus("http://shop.example/", { lookup, request }), 200);
  assert.deepEqual(asked, [["https://shop.example/", "93.184.216.34", "HEAD"], ["https://www.shop.example/home", "93.184.216.35", "HEAD"]]);
  await assert.rejects(publicPageStatus("https://shop.example/in", { lookup, request }), /internal network/);
  assert.equal(asked.some(([href]) => href.includes("inside.example")), false);
  await assert.rejects(publicPageStatus("https://shop.example/loop", { lookup, request }), /Too many redirects/);
  await assert.rejects(publicPageStatus("ftp://shop.example/", { lookup, request }), /public web addresses/);
  assert.equal(await publicPageStatus("https://shop.example/", { lookup, request: async () => { throw Object.assign(new Error("x"), { status: 999 }); } }), 999);
});
