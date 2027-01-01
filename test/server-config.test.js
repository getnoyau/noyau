// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { hostFromMigration, migrateListenHost, parseServerValue, readServerConfig, writeServerConfig, resolveServerConfig } from "../apps/server/server-config.js";
import { runConfig } from "../apps/server/cli-config.js";
import { registerServerConfigRoutes } from "../apps/server/server-config-routes.js";
import { render as renderSystemd, variablesIn } from "../apps/server/platform/service-systemd.js";
import { render as renderLaunchd } from "../apps/server/platform/service-launchd.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-server-config-"));

test("parseServerValue validates ports, address, URL and booleans", () => {
  assert.equal(parseServerValue("https-port", "8443"), 8443);
  assert.throws(() => parseServerValue("port", "70000"), /port must be an integer/);
  assert.throws(() => parseServerValue("port", "abc"), /port must be an integer/);
  assert.equal(parseServerValue("host", "127.0.0.1"), "127.0.0.1");
  assert.equal(parseServerValue("behind-proxy", "oui"), true);
  assert.equal(parseServerValue("behindProxy", "false"), false);
  assert.equal(parseServerValue("public-url", "https://noyau.example.com/"), "https://noyau.example.com");
  assert.throws(() => parseServerValue("public-url", "ftp://x"), /https/);
  assert.throws(() => parseServerValue("couleur", "bleu"), /Unknown setting/);
});

test("priority: environment variable > server.json > default; proxy listens on 127.0.0.1", async () => {
  const dir = await tmp();
  await writeServerConfig(dir, { port: 8080, behindProxy: true });
  const file = await readServerConfig(dir);
  const fromFile = resolveServerConfig({ file, env: {} });
  assert.equal(fromFile.port, 8080);
  assert.equal(fromFile.source.port, "file");
  assert.equal(fromFile.host, "127.0.0.1");
  assert.equal(fromFile.httpsPort, 4243);
  const fromEnv = resolveServerConfig({ file, env: { NOYAU_PORT: "9000", HOST: "0.0.0.0" } });
  assert.equal(fromEnv.port, 9000);
  assert.equal(fromEnv.source.port, "env:NOYAU_PORT");
  assert.equal(fromEnv.host, "0.0.0.0");
  const invalidEnv = resolveServerConfig({ file, env: { PORT: "abc" } });
  assert.equal(invalidEnv.port, 8080);
  await writeServerConfig(dir, { behindProxy: null });
  assert.deepEqual(await readServerConfig(dir), { port: 8080 });
  assert.equal((await fs.stat(path.join(dir, "server.json"))).mode & 0o777, 0o600);
});

test("noyau config set: writes server.json then restarts the installed service", async () => {
  const dir = await tmp();
  const unit = path.join(dir, "noyau.service");
  await fs.writeFile(unit, "[Service]\nExecStart=node noyau.mjs start\n");
  const restarted = [];
  const implementation = { service: { kind: "systemd", variablesIn, status: async () => ({ installed: true, file: unit }), restartCommand: () => ["systemctl", ["--user", "restart", "noyau.service"]], install: async () => assert.fail("unité sans PORT : pas de régénération") } };
  const lines = [];
  const code = await runConfig({ args: ["set", "port", "8080"], dataDir: dir, implementation, env: {}, log: (line) => lines.push(line), isFree: async () => true, restart: async (command) => restarted.push(command) });
  assert.equal(code, 0);
  assert.deepEqual(await readServerConfig(dir), { port: 8080 });
  assert.equal(restarted.length, 1);
  assert.match(lines.join("\n"), /port = 8080/);
  const quiet = await runConfig({ args: ["set", "port", "8090"], dataDir: dir, implementation, env: {}, log: () => {}, isFree: async () => true, restart: async (command) => restarted.push(command), noRestart: true });
  assert.equal(quiet, 0);
  assert.equal(restarted.length, 1);
});

async function serve(t, { admin = true, isFree = async () => true } = {}) {
  const dir = await tmp();
  const app = express();
  app.use(express.json());
  registerServerConfigRoutes(app, { isAdmin: () => admin, dataDir: dir, running: resolveServerConfig({ env: {} }), env: {}, isFree });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/server-config`;
  return { dir, base };
}

test("/api/server-config: admin only", async (t) => {
  const { base } = await serve(t, { admin: false });
  assert.equal((await fetch(base)).status, 403);
  assert.equal((await fetch(base, { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 403);
});

test("/api/server-config: saves, flags the restart, refuses a taken (409) or invalid (400) port", async (t) => {
  const { dir, base } = await serve(t, { isFree: async (port) => port !== 8080 });
  const put = (body) => fetch(base, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const busy = await put({ port: "8080" });
  assert.equal(busy.status, 409);
  assert.deepEqual(await busy.json(), { error: "Port 8080 is already in use on this machine.", field: "port", suggestion: 8081 });
  assert.equal((await put({ port: "abc" })).status, 400);
  const ok = await put({ port: "8081", behindProxy: true, publicUrl: "https://noyau.example.com" });
  assert.equal(ok.status, 200);
  const view = await ok.json();
  assert.equal(view.next.port, 8081);
  assert.equal(view.next.host, "127.0.0.1");
  assert.equal(view.restartRequired, true);
  assert.equal(view.running.port, 4242);
  assert.deepEqual(await readServerConfig(dir), { port: 8081, behindProxy: true, publicUrl: "https://noyau.example.com" });
});

test("services: without an explicit port, the unit pins neither PORT nor HOST", () => {
  const systemd = renderSystemd({ appDir: "/opt/noyau", dataDir: "/srv/noyau-data", home: "/home/demo" });
  assert.doesNotMatch(systemd, /PORT=|HOST=/);
  assert.match(renderSystemd({ appDir: "/opt/noyau", dataDir: "/d", port: 4300, home: "/home/demo" }), /Environment=PORT=4300/);
  const launchd = renderLaunchd({ appDir: "/opt/noyau", dataDir: "/srv/noyau-data", home: "/Users/demo" });
  assert.doesNotMatch(launchd, /<key>PORT<\/key>|<key>HOST<\/key>/);
});

test("listen address: 127.0.0.1 by default for a new install", async (t) => {
  const dir = await tmp();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  assert.equal(resolveServerConfig({ file: {}, env: {} }).host, "127.0.0.1");
  assert.equal(await migrateListenHost(dir, { env: {} }), false);
  assert.equal((await readServerConfig(dir)).host, undefined);
});

test("listen address: an existing install keeps 0.0.0.0, written to server.json", async (t) => {
  for (const marker of ["instance-id", "profiles.json", "login-sessions.json", "tls"]) {
    const dir = await tmp();
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    if (marker === "tls") await fs.mkdir(path.join(dir, marker)); else await fs.writeFile(path.join(dir, marker), "{}");
    await writeServerConfig(dir, { port: 8080 });
    const lines = [];
    assert.equal(await migrateListenHost(dir, { env: {}, log: (line) => lines.push(line) }), true, marker);
    assert.deepEqual(await readServerConfig(dir), { port: 8080, host: "0.0.0.0" });
    assert.equal(resolveServerConfig({ file: await readServerConfig(dir), env: {} }).host, "0.0.0.0");
    assert.equal(await hostFromMigration(dir), true);
    assert.match(lines[0], /0\.0\.0\.0/);
    // Idempotent: a second start leaves the file alone.
    assert.equal(await migrateListenHost(dir, { env: {} }), false);
  }
});
