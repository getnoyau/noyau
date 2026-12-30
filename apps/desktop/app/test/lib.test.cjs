// SPDX-License-Identifier: AGPL-3.0-only
const test = require("node:test");
const assert = require("node:assert/strict");
const lib = require("../lib.cjs");

test("server address: normalized, https by default, nothing but http(s)", () => {
  assert.equal(lib.normalizeServer("mon-pc:4242"), "https://mon-pc:4242");
  assert.equal(lib.normalizeServer(" http://localhost:4242/agents?x=1 "), "http://localhost:4242");
  assert.equal(lib.normalizeServer("file:///etc/passwd"), null);
  assert.equal(lib.normalizeServer("https://user:pw@host"), null);
  assert.equal(lib.normalizeServer(""), null);
});

test("local network: only macOS, only ERR_ADDRESS_UNREACHABLE, never this machine", () => {
  assert.equal(lib.localNetworkBlocked({ platform: "darwin", code: -109, url: "https://10.0.0.5:4242/" }), true);
  assert.equal(lib.localNetworkBlocked({ platform: "darwin", code: -109, url: "http://localhost:4242/" }), false);
  assert.equal(lib.localNetworkBlocked({ platform: "darwin", code: -102, url: "https://10.0.0.5:4242/" }), false);
  assert.equal(lib.localNetworkBlocked({ platform: "win32", code: -109, url: "https://10.0.0.5:4242/" }), false);
  assert.equal(lib.localNetworkBlocked({ platform: "darwin", code: -109, url: "not a url" }), false);
});

test("windows: only the server and a blank tab stay in the app", () => {
  const server = "https://pc.ts.net:4242";
  assert.equal(lib.staysInApp(server, "https://pc.ts.net:4242/files/a.html"), true);
  assert.equal(lib.staysInApp(server, "about:blank"), true);
  assert.equal(lib.staysInApp(server, "https://pc.ts.net/"), false);
  assert.equal(lib.staysInApp(server, "https://example.com/"), false);
  assert.equal(lib.staysInApp(server, "file:///etc/hosts"), false);
  assert.equal(lib.staysInApp(null, "https://example.com/"), false);
});

test("permissions: the server's own pages only, not what they embed", () => {
  const server = "https://pc.ts.net:4242"; const topUrl = `${server}/agents`;
  assert.equal(lib.permissionAllowed({ server, permission: "media", topUrl, frameUrl: `${server}/agents` }), true);
  assert.equal(lib.permissionAllowed({ server, permission: "media", topUrl, frameUrl: "https://example.com/" }), false);
  assert.equal(lib.permissionAllowed({ server, permission: "clipboard-read", topUrl, frameUrl: "" }), false);
  assert.equal(lib.permissionAllowed({ server, permission: "clipboard-read", topUrl: "https://example.com/", frameUrl: server }), false);
  assert.equal(lib.permissionAllowed({ server, permission: "geolocation", topUrl, frameUrl: topUrl }), false);
  assert.equal(lib.permissionAllowed({ server: null, permission: "media", topUrl, frameUrl: topUrl }), false);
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

test("noyau:// links: agent, view, server; the rest ignored", () => {
  assert.deepEqual(lib.parseDeepLink("noyau://session/noyau-claude-abc"), { session: "noyau-claude-abc" });
  assert.deepEqual(lib.parseDeepLink("noyau://view/todos"), { view: "todos" });
  assert.deepEqual(lib.parseDeepLink("noyau://connect?server=pc.ts.net:4242"), { server: "https://pc.ts.net:4242" });
  assert.equal(lib.parseDeepLink("noyau://session/../x"), null);
  assert.equal(lib.parseDeepLink("https://example.com"), null);
});

test("same origin only, discovery in https then http order", async () => {
  assert.equal(lib.sameOrigin("https://pc:4242", "https://pc:4242/?view=todos"), true);
  assert.equal(lib.sameOrigin("https://pc:4242", "http://localhost:5400/"), false);
  const tried = [];
  assert.equal(await lib.discover({ probeFn: async (origin) => { tried.push(origin); return origin.startsWith("http:"); } }), "http://localhost:4242");
  assert.deepEqual(tried, ["https://localhost:4242", "http://localhost:4242"]);
});

test("settings: invalid values dropped, recent servers deduplicated", () => {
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

test("hidden in the tray, the page is told so: background throttling is never switched off", () => {
  // backgroundThrottling: false keeps document.hidden at false, so a window nobody sees goes on drawing and polling.
  const main = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "main.cjs"), "utf8");
  assert.doesNotMatch(main, /backgroundThrottling:\s*false/);
});

test("only a plain RustDesk connection link is handed to the system", () => {
  const { isRemoteControlLink } = require("../lib.cjs");
  for (const url of ["rustdesk://connection/new/123456789", "rustdesk://connection/new/192.168.1.20:21118"]) assert.equal(isRemoteControlLink(url), true, url);
  for (const url of ["rustdesk://password/abc", "rustdesk://config/abc", "rustdesk://connection/new/123456789?password=x", "rustdesk://connection/new/a/r@host", "file:///etc/passwd"]) assert.equal(isRemoteControlLink(url), false, url);
});
