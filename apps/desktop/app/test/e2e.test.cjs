// SPDX-License-Identifier: AGPL-3.0-only
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createDesktopE2e, cleanHomeSettings, isRelayHost, loadModules } = require("../e2e.cjs");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-desktop-e2e-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const KEY = "A".repeat(43);

function harness({ fail = null } = {}) {
  const calls = [];
  let handler = null;
  const protocol = { handle: (scheme, fn) => { calls.push(["handle", scheme]); handler = fn; }, unhandle: (scheme) => { calls.push(["unhandle", scheme]); handler = null; } };
  const net = { fetch: async (request) => ({ via: "net", url: request.url }) };
  let current = { homeKeys: {}, homePlain: [] };
  class FakeClient {
    constructor(options) { this.options = options; this.state = { fingerprint: "ABCD EF01 2345 6789" }; }
    async channel() { if (fail) throw Object.assign(new Error(fail), { code: fail }); if (!this.options.pins.get()) this.options.pins.set(KEY); }
    async fetch(request) { return { via: "e2e", url: request.url }; }
    openSocket() { return new EventTarget(); }
    close() { this.closed = true; }
  }
  const e2e = createDesktopE2e({ protocol, net, settings: () => current, save: () => calls.push(["save"]), cookieFile: path.join(dir, "cookies.json"), load: async () => ({ E2eClient: FakeClient, CookieJar: class { constructor() {} } }) });
  return { e2e, calls, protocol, request: (url) => handler({ url }), handled: () => Boolean(handler), settings: () => current };
}

test("Noyau Connect: channel established, only the instance's requests go through it", async () => {
  const { e2e, request, settings, handled, calls } = harness();
  const result = await e2e.prepare("https://box-home.getnoyau.com");
  assert.equal(result.mode, "e2e");
  assert.equal(settings().homeKeys["https://box-home.getnoyau.com"], KEY, "first use pins the key");
  assert.equal((await request("https://box-home.getnoyau.com/api/x")).via, "e2e");
  assert.equal((await request("https://cdn.example/a.js")).via, "net");
  assert.deepEqual(e2e.state(), { active: true, origin: "https://box-home.getnoyau.com", fingerprint: "ABCD EF01 2345 6789" });
  e2e.forget("https://box-home.getnoyau.com");
  assert.equal(handled(), false);
  assert.equal(settings().homeKeys["https://box-home.getnoyau.com"], undefined);
  assert.ok(calls.some(([name]) => name === "unhandle"));
});

test("Noyau Connect: changed key blocked, old instance on explicit consent", async () => {
  assert.equal((await harness({ fail: "key-mismatch" }).e2e.prepare("https://box-home.getnoyau.com")).mode, "blocked");
  const old = harness({ fail: "unavailable" });
  assert.equal((await old.e2e.prepare("https://box-home.getnoyau.com")).mode, "unavailable");
  old.e2e.allowPlain("https://box-home.getnoyau.com");
  assert.equal((await old.e2e.prepare("https://box-home.getnoyau.com")).mode, "plain");
  assert.equal(old.handled(), false);
});
