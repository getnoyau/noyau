// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { assertPublicHost, isPrivateAddress, normalizeServerUrl, guardedFetch } from "./git-url-guard.js";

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
