// SPDX-License-Identifier: AGPL-3.0-only
const test = require("node:test");
const assert = require("node:assert/strict");
const lib = require("../lib.cjs");

test("adresse du serveur : normalisée, https par défaut, rien d'autre que http(s)", () => {
  assert.equal(lib.normalizeServer("mon-pc:4242"), "https://mon-pc:4242");
  assert.equal(lib.normalizeServer(" http://localhost:4242/agents?x=1 "), "http://localhost:4242");
  assert.equal(lib.normalizeServer("file:///etc/passwd"), null);
  assert.equal(lib.normalizeServer("https://user:pw@host"), null);
  assert.equal(lib.normalizeServer(""), null);
});

test("certificates: pin local and remote on first access, reject changes", () => {
  assert.equal(lib.certificateDecision({ url: "https://localhost:4242/", fingerprint: "a" }), "ask");
  assert.equal(lib.certificateDecision({ url: "https://localhost:4242/", fingerprint: "b", pins: { "localhost:4242": "a" } }), "mismatch");
  assert.equal(lib.certificateDecision({ url: "https://localhost:4242/", fingerprint: "" }), "refuse");
  assert.equal(lib.certificateDecision({ url: "https://pc.ts.net:4242/", fingerprint: "a" }), "ask");
  assert.equal(lib.certificateDecision({ url: "https://pc.ts.net:4242/", fingerprint: "a", pins: { "pc.ts.net:4242": "a" } }), "accept");
  assert.equal(lib.certificateDecision({ url: "https://pc.ts.net:4242/", fingerprint: "b", pins: { "pc.ts.net:4242": "a" } }), "mismatch");
  assert.equal(lib.certificateDecision({ url: "pas une url", fingerprint: "a" }), "refuse");
});

test("liens noyau:// : agent, vue, serveur ; le reste ignoré", () => {
  assert.deepEqual(lib.parseDeepLink("noyau://session/noyau-claude-abc"), { session: "noyau-claude-abc" });
  assert.deepEqual(lib.parseDeepLink("noyau://view/todos"), { view: "todos" });
  assert.deepEqual(lib.parseDeepLink("noyau://connect?server=pc.ts.net:4242"), { server: "https://pc.ts.net:4242" });
  assert.equal(lib.parseDeepLink("noyau://session/../x"), null);
  assert.equal(lib.parseDeepLink("https://example.com"), null);
});

test("même origine seulement, découverte dans l'ordre https puis http", async () => {
  assert.equal(lib.sameOrigin("https://pc:4242", "https://pc:4242/?view=todos"), true);
  assert.equal(lib.sameOrigin("https://pc:4242", "http://localhost:5400/"), false);
  const tried = [];
  assert.equal(await lib.discover({ probeFn: async (origin) => { tried.push(origin); return origin.startsWith("http:"); } }), "http://localhost:4242");
  assert.deepEqual(tried, ["https://localhost:4242", "http://localhost:4242"]);
});

test("réglages : valeurs invalides écartées, serveurs récents dédoublonnés", () => {
  const settings = lib.cleanSettings({ server: "javascript:alert(1)", recent: ["pc:1", "https://pc:1", 3], bounds: { x: 1 }, closeToTray: false });
  assert.equal(settings.server, null);
  assert.deepEqual(settings.recent, ["https://pc:1"]);
  assert.equal(settings.bounds, null);
  assert.equal(settings.closeToTray, false);
  assert.deepEqual(lib.rememberServer(settings, "https://b:2").recent, ["https://b:2", "https://pc:1"]);
});

test("settings: a file saved with a UTF-8 BOM still loads", () => {
  assert.equal(lib.parseSettings('\uFEFF{"server":"https://pc:4242"}').server, "https://pc:4242");
  assert.throws(() => lib.parseSettings("not json"));
});

test("connection bridge: only the exact local page is allowed", () => {
  const page = "/opt/noyau/connect/index.html";
  assert.equal(lib.isConnectPage("file:///opt/noyau/connect/index.html", page), true);
  for (const url of ["file:///tmp/index.html", "file:///opt/noyau/connect/index.html?other", "https://example.com", "file:///opt/noyau/connect/../other.html"]) {
    assert.equal(lib.isConnectPage(url, page), false);
  }
});
