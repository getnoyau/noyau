// SPDX-License-Identifier: AGPL-3.0-only
// What an install already in use keeps after the update that brought the security fixes. Each file is written the way
// the earlier version saved it, then read by the current code.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ApiTokenService } from "./api-tokens.js";
import { BackgroundAlertService } from "./background-alerts.js";
import { assertPrivateLink, linkedEnvironmentsSecretKey, LinkedEnvironmentsStore } from "./linked-environments.js";
import { LoginSessions } from "./login-sessions.js";
import { McpOAuthManager } from "./mcp-oauth-gateway.js";
import { PluginDevices } from "./plugins/devices.js";
import { hostFromMigration, migrateListenHost, readServerConfig, resolveServerConfig } from "./server-config.js";
import { SessionStore } from "./session-store.js";
import { seal } from "./vault.js";

const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const HOUR = 3_600_000;

async function dataDir(t, files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-upgrade-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10 })); // last-use stamps are written in the background
  for (const [name, value] of Object.entries(files)) await fs.writeFile(path.join(dir, name), JSON.stringify(value));
  return dir;
}

test("an install moved to 0.0.0.0 by the earlier migration keeps that address, start after start", async (t) => {
  const marker = { host: "0.0.0.0", reason: "former default", at: "2026-10-01T00:00:00.000Z" };
  const dir = await dataDir(t, { "server.json": { host: "0.0.0.0" }, "listen-host-migration.json": marker, "instance-id": "abc", "profiles.json": {} });
  for (let start = 0; start < 2; start += 1) assert.equal(await migrateListenHost(dir, { env: {} }), false);
  assert.equal(resolveServerConfig({ file: await readServerConfig(dir), env: {} }).host, "0.0.0.0");
  assert.equal(await hostFromMigration(dir), true);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "listen-host-migration.json"), "utf8")), marker);
});

test("an install older than the 127.0.0.1 default, never migrated, is still kept on 0.0.0.0", async (t) => {
  const dir = await dataDir(t, { "instance-id": "abc", "profiles.json": {} });
  assert.equal(await migrateListenHost(dir, { env: {} }), true);
  assert.equal(resolveServerConfig({ file: await readServerConfig(dir), env: {} }).host, "0.0.0.0");
});

test("sessions, API tokens and paired phones saved before the update still work", async (t) => {
  const now = Date.now();
  const secret = crypto.randomBytes(32).toString("base64url");
  const sessionId = crypto.randomBytes(16).toString("hex");
  const dir = await dataDir(t, {
    "login-sessions.json": { [sessionId]: { profileId: "admin", createdAt: now - HOUR, lastSeenAt: now, expiresAt: now + HOUR, remember: true, device: "iPhone", address: "10.8.0.x", method: "password" } },
    "api-tokens.json": { "0123456789abcdef": { profileId: "admin", name: "script", scope: "full", createdAt: now - HOUR, expiresAt: null, hash: sha(secret) } },
    "devices.json": { social: [{ id: "d1", profileId: "admin", label: "Phone", hash: sha("plugin-device-token"), createdAt: now - HOUR, expiresAt: now + HOUR }] },
    "background-alerts.json": { seq: 0, items: [], devices: { [sha("phone-alert-token")]: { profileId: "admin", deviceId: "phone-0001", platform: "ios", createdAt: now - HOUR, lastSeenAt: now - HOUR } } },
  });

  const store = new SessionStore(path.join(dir, "login-sessions.json"));
  await store.load();
  assert.ok(new LoginSessions({ store }).check(sessionId, "admin"));

  const tokens = new ApiTokenService({ file: path.join(dir, "api-tokens.json"), profiles: { get: (id) => (id === "admin" ? { id } : null) } });
  await tokens.load();
  assert.equal(tokens.authenticate(`nyk_0123456789abcdef_${secret}`)?.profileId, "admin");
  assert.equal(tokens.active("0123456789abcdef"), true);

  const devices = new PluginDevices({ file: path.join(dir, "devices.json") });
  await devices.load();
  assert.equal(devices.authenticate("social", "plugin-device-token")?.profileId, "admin");

  const alerts = new BackgroundAlertService({ file: path.join(dir, "background-alerts.json"), isActive: (id) => id === "admin" });
  await alerts.load();
  assert.ok(alerts.poll("phone-alert-token", 0));
});

test("a remote MCP sign-in saved in clear stays connected, and its tokens are then sealed", async (t) => {
  const dir = await dataDir(t, { "mcp.json": { srv: { clientId: "c", accessToken: "access-in-clear", refreshToken: "refresh-in-clear", expiresAt: null, updatedAt: "2026-12-01T00:00:00.000Z" } } });
  const file = path.join(dir, "mcp.json");
  for (let start = 0; start < 2; start += 1) {
    const manager = new McpOAuthManager(file, "signing-secret");
    await manager.load();
    assert.equal(manager.status("srv").connected, true);
  }
  assert.doesNotMatch(await fs.readFile(file, "utf8"), /in-clear/);
});

test("a linked environment saved on a private or VPN address keeps its token and can still be reached", async (t) => {
  const secret = "signing-secret";
  const sealedToken = seal(linkedEnvironmentsSecretKey(secret), { token: "ny-remote" });
  const urls = ["http://10.8.0.2:4242", "http://100.101.102.103:4242", "http://192.168.1.20:4242", "http://[fd7a:115c:a1e0::1]:4242", "http://studio:4242", "http://studio.tail1234.ts.net:4242", "https://lab.example.com"];
  const dir = await dataDir(t, { "env.json": { environments: urls.map((url, index) => ({ id: `env-${index}`, name: url, url, sealedToken })) } });
  const lookup = async () => [{ address: "100.101.102.103" }];
  const store = new LinkedEnvironmentsStore(path.join(dir, "env.json"), secret);
  await store.load();
  for (const [index, url] of urls.entries()) {
    const entry = store.getRaw(`env-${index}`);
    assert.equal(await assertPrivateLink(entry.url, { lookup }), new URL(url).origin);
    assert.equal(store.tokenFor(entry), "ny-remote");
  }
});
