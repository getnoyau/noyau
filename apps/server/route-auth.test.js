// SPDX-License-Identifier: AGPL-3.0-only
// Every route of the real server, read from Express itself: only an explicit list answers before the session check,
// and nothing else gives a 2xx (or crashes) without credentials.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { root, startServer } from "./test-support/real-server.js";

// Reviewed public surface (docs/audits/securite-2026-12.md). A new entry needs its own authentication (grant, signature, LAN-only…).
// The picker avatar answers only while the opt-in account picker already lists that same profile.
const PUBLIC = new Set([
  "GET /plugin-frame/:token/*file", // signed path token
  "GET /html-frame.html", // static build file without data; only adds its sandbox headers (agent-written HTML preview)
  "POST /api/auth/passkey/options", "POST /api/auth/passkey/session", "POST /api/auth/biometric/session",
  "GET /api/auth/oidc/status", "GET /api/auth/oidc/start", "GET /api/auth/oidc/callback", // OIDC PKCE state + JWKS signature
  "GET /api/auth/profiles", "GET /api/auth/profiles/:id/avatar", "POST /api/setup", "POST /api/auth", "POST /api/auth/signup",
  "GET /api/auth/invitation", "POST /api/auth/invitation", "POST /api/auth/switch", "POST /api/logout", "GET /api/auth/session",
  "POST /api/auth/device-approval", // 256-bit signed request of the waiting device; a session only after an approval
  "POST /api/auth/device-approval/resume", // hands back, once, the request kept in the caller's own cookie
  "GET /noyau-ca.cer", "GET /noyau-easy.cer", "GET /version.json", "GET /manifest.webmanifest", "POST /share-target",
  "GET /install/build/:grant/manifest.plist", "GET /install/build/:grant/:filename", "GET /download/project-file/:grant/:filename", // signed grants
  "GET /notification-icon/:id", "GET /api/oauth/onenote/callback", "GET /api/google/oauth/callback", "GET /api/mcp-servers/oauth/callback", // OAuth state (single-use, bound to the member)
  "GET /api/oauth/playbook/callback", // OAuth state (192-bit, single-use, 20 min, bound to the playbook run)
  "GET /api/plugins/:id/return/*path", "GET /api/finance/banking/callback", // only a page sending the browser on, same-site, to a declared plugin route
  "GET /api/exposure/probe",
  "POST /api/pairing/ready", "POST /api/pairing/start", "POST /api/pairing/reveal", "POST /api/pairing/poll", "POST /api/pairing/cancel", // LAN, TLS, no browser
  "GET /api/runners/install.sh", "GET /api/runners/install.ps1", "GET /api/runners/files/:name", "POST /api/runners/pair", // one-time code, throttled
  "POST /api/extension/pair", // one-time code from Settings, hashed, 10 min, throttled
  "POST /api/extension/pair-request", "POST /api/extension/pair-request/status", // throttled request; key only after a signed-in approval, to the 256-bit secret holder
  "GET /api/mobile/background-alerts/poll", // device token
  "USE /api/plugins/:id/device", // plugin device token, only the routes the plugin opened to devices
  "USE /api/webhooks", "POST /api/webhooks/:hookId", // secret URL + HMAC
  "POST /api/webhooks/telegram/:botId", // Telegram secret_token header, 404 otherwise
  "POST /api/webhooks/github", // per-project HMAC (X-Hub-Signature-256), 401 otherwise
  "USE /v1", // gateway keys
  // Pairing of two Noyau (docs/backup-design.md section 8): LAN or VPN, TLS, no browser. The steps answer only while the owner's window is open.
  "POST /api/peer/v1/pair/start", "POST /api/peer/v1/pair/reveal", "POST /api/peer/v1/pair/complete", "POST /api/peer/v1/pair/alive", "POST /api/peer/v1/pair/cancel",
  // Object store of a paired source: its pairing token, for its one repository.
  ...["GET ", "DELETE "].map((method) => `${method}/api/peer/v1/repositories/:id`),
  ...["GET /object", "PUT /object", "DELETE /object", "GET /list", "GET /modified", "POST /move", "POST /hashes", "POST /lock", "DELETE /lock", "PUT /key"].map((route) => route.replace(" ", " /api/peer/v1/repositories/:id")),
  // Members of a group: signed with the member's identity key, or a membership list signed by one; refused otherwise
  // (peer/takeover.test.js). Joining a group, the last two, takes the pairing token.
  "GET /api/peer/v1/group/:groupId/state", "PUT /api/peer/v1/group/:groupId/list", "POST /api/peer/v1/group/:groupId/repository", "POST /api/peer/v1/group/:groupId/election",
  "GET /api/peer/v1/repositories/:id/member", "PUT /api/peer/v1/repositories/:id/group",
]);
const publicPath = (route) => PUBLIC.has(`${route.method} ${route.path}`) || /^\/api\/mobile\/groceries(?:\/|$)/.test(route.path) || /^\/v1(?:\/|$)/.test(route.path);

test("routes: only the reviewed surface answers before the session check, the rest refuses anonymous callers", { timeout: 600_000 }, async (t) => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-routes-"));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const dump = path.join(scratch, "routes.json");
  const server = await startServer(t, { env: { NODE_OPTIONS: `--import ${path.join(root, "apps/server/test-support/route-recorder.mjs")}`, NOYAU_ROUTE_DUMP: dump } });
  process.kill(server.pid, "SIGUSR2");
  let routes = null;
  // A half-written dump does not parse yet: read it again.
  for (let i = 0; i < 50 && !routes; i += 1) { routes = await fs.readFile(dump, "utf8").then(JSON.parse).catch(() => null); if (!routes) await new Promise((r) => setTimeout(r, 100)); }
  assert.ok(routes?.gateSeq !== null, "session check found");
  assert.ok(routes.routes.length > 600, `routes recorded: ${routes.routes.length}`);
  const unreviewed = routes.routes.filter((route) => route.public && !publicPath(route) && route.method !== "CONNECT").map((route) => `${route.method} ${route.path}`);
  assert.deepEqual(unreviewed, [], "public routes missing from the reviewed list");

  const fill = (url) => url.replace(/:(\w+)/g, "zz-$1").replace(/\*(\w+)/g, "zz/file");
  const anonymous = server.anyone("");
  const open = [];
  for (const route of routes.routes) {
    if (route.public || route.method === "CONNECT") continue;
    const method = route.method === "USE" ? "GET" : route.method;
    const response = await anonymous(method, fill(route.path), { json: ["GET", "HEAD"].includes(method) ? undefined : {} });
    if (![401, 403, 404].includes(response.status)) open.push(`${route.method} ${route.path} -> ${response.status}`);
  }
  assert.deepEqual(open, [], "routes answering an anonymous caller");
});

test("GET /api/health: admins only, no agent token, no personal path", { timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  assert.equal((await server.anyone("")("GET", "/api/health")).status, 401);
  assert.equal((await server.sam("GET", "/api/health")).status, 403, "a member is refused");
  const agent = await server.anyone(agentToken(server.master, "alex-agent"))("GET", "/api/health");
  assert.deepEqual([agent.status, agent.data?.code], [403, "person-only"], "an admin's agent is refused");
  await fs.writeFile(path.join(server.data, "last-crash.json"), JSON.stringify({ at: new Date().toISOString(), message: `EACCES ${path.join(server.data, "profiles.json")} ${path.join(os.homedir(), "x")}` }));
  const health = await server.alex("GET", "/api/health");
  assert.equal(health.status, 200);
  assert.match(health.data.lastCrash.message, /^EACCES ~\/profiles\.json ~\/x$/);
  const { version } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(health.data.version, version);
  assert.ok(health.data.uptimeSeconds >= 0 && health.data.memory.rss > 0);
  assert.equal(typeof health.data.queues.pendingWrites, "number");
  // CI machines have no engine CLI installed: the list may be empty, its entries keep a fixed shape.
  assert.ok(Array.isArray(health.data.engines));
  for (const engine of health.data.engines) assert.deepEqual(Object.keys(engine).sort(), ["available", "checkedAt", "engine", "error", "installed", "label", "latest", "updating"]);
  const text = JSON.stringify(health.data);
  for (const leak of [server.data, server.dir, root, os.homedir()]) assert.ok(!text.includes(leak), `leaks ${leak}`);
});
