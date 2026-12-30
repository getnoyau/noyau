// SPDX-License-Identifier: AGPL-3.0-only
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { createDesktopE2e, cleanHomeSettings, isRelayHost, loadModules } = require("../e2e.cjs");
const lib = require("../lib.cjs");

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

test("Noyau Connect: relay domain, settings cleaned", () => {
  assert.equal(isRelayHost("https://box-home.getnoyau.com"), true);
  assert.equal(isRelayHost("https://box-home.getnoyau.com.evil.example"), false);
  assert.equal(isRelayHost("https://review.getnoyau.com"), false, "another site of the same domain");
  assert.equal(isRelayHost("https://192.168.1.2:4242"), false);
  assert.deepEqual(cleanHomeSettings({ homeKeys: { "https://a.example": KEY, "https://b.example/path": KEY, "https://c.example": "court" }, homePlain: ["https://a.example", "http://x", 4] }), { homeKeys: { "https://a.example": KEY }, homePlain: ["https://a.example"] });
  assert.deepEqual(lib.cleanSettings({}).homeKeys, {});
});

test("Noyau Connect : serveur ordinaire, aucune interception", async () => {
  const { e2e, handled } = harness();
  assert.deepEqual(await e2e.prepare("https://192.168.1.2:4242"), { mode: "direct" });
  assert.equal(handled(), false);
});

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

test("Noyau Connect: shared modules load from the main process", async () => {
  const modules = await loadModules();
  assert.equal(typeof modules.E2eClient, "function");
  assert.equal(typeof modules.createClientHello, "function");
  assert.equal(await modules.e2eSupported(), true);
});
