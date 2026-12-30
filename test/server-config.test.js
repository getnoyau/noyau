// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { hostFromMigration, migrateListenHost, parseServerValue, readServerConfig, writeServerConfig, resolveServerConfig, suggestPort } from "../apps/server/server-config.js";
import { runConfig } from "../apps/server/cli-config.js";
import { registerServerConfigRoutes } from "../apps/server/server-config-routes.js";
import { render as renderSystemd, variablesIn } from "../apps/server/platform/service-systemd.js";
import { render as renderLaunchd } from "../apps/server/platform/service-launchd.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-server-config-"));
const noService = { service: { kind: "systemd", status: async () => ({ installed: false }) } };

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

test("suggestPort skips taken and reserved ports", async () => {
  const busy = new Set([8081, 8082]);
  assert.equal(await suggestPort(8081, { skip: [8083], isFree: async (port) => !busy.has(port) }), 8084);
  assert.equal(await suggestPort(1, { tries: 3, isFree: async () => false }), null);
});

test("noyau config set: taken port → free port suggested, nothing written", async () => {
  const dir = await tmp();
  const lines = [];
  const code = await runConfig({ args: ["set", "port", "8080"], dataDir: dir, implementation: noService, env: {}, log: (line) => lines.push(line), isFree: async (port) => port !== 8080 });
  assert.equal(code, 1);
  assert.match(lines.join("\n"), /8080 is already in use.*noyau config set port 8081/);
  assert.deepEqual(await readServerConfig(dir), {});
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

test("noyau config flags an environment variable that wins", async () => {
  const dir = await tmp();
  const lines = [];
  await runConfig({ args: ["set", "host", "127.0.0.1"], dataDir: dir, implementation: noService, env: { HOST: "0.0.0.0" }, log: (line) => lines.push(line) });
  assert.match(lines.join("\n"), /HOST takes precedence/);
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

test("server-config: HOST equal to the machine name (openSUSE, tcsh) is not a listen address", () => {
  const file = { host: "127.0.0.1" };
  assert.equal(resolveServerConfig({ file, env: { HOST: "opensuse-root" }, hostname: "opensuse-root" }).host, "127.0.0.1");
  assert.equal(resolveServerConfig({ env: { HOST: "pc" }, hostname: "pc.lan" }).host, "127.0.0.1");
  assert.equal(resolveServerConfig({ env: { HOST: "0.0.0.0", NOYAU_HOST: "127.0.0.1" }, hostname: "pc" }).source.host, "env:NOYAU_HOST");
  assert.equal(resolveServerConfig({ env: { HOST: "192.168.1.5" }, hostname: "pc" }).source.host, "env:HOST");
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

test("listen address: migration has no effect if the address is already chosen, set by variable or behind a proxy", async (t) => {
  const make = async (config) => {
    const dir = await tmp();
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    await fs.writeFile(path.join(dir, "instance-id"), "x");
    if (config) await writeServerConfig(dir, config);
    return dir;
  };
  const chosen = await make({ host: "127.0.0.1" });
  assert.equal(await migrateListenHost(chosen, { env: {} }), false);
  assert.equal((await readServerConfig(chosen)).host, "127.0.0.1");
  const proxied = await make({ behindProxy: true });
  assert.equal(await migrateListenHost(proxied, { env: {} }), false);
  assert.equal(resolveServerConfig({ file: await readServerConfig(proxied), env: {} }).host, "127.0.0.1");
  const docker = await make(null);
  assert.equal(await migrateListenHost(docker, { env: { HOST: "0.0.0.0" } }), false);
  assert.equal((await readServerConfig(docker)).host, undefined);
  // HOST set by the shell to the machine name is not a choice: the install still keeps 0.0.0.0.
  const opensuse = await make(null);
  assert.equal(await migrateListenHost(opensuse, { env: { HOST: "pc" }, hostname: "pc" }), true);
});

test("noyau config get host migrates an existing install first (install.sh reads stdout)", async (t) => {
  const dir = await tmp();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "profiles.json"), "{}");
  const lines = [];
  const original = console.error;
  console.error = () => {};
  try { await runConfig({ args: ["get", "host"], dataDir: dir, implementation: noService, env: {}, log: (line) => lines.push(line) }); }
  finally { console.error = original; }
  assert.deepEqual(lines, ["0.0.0.0"]);
});

test("listen address: the second start of a new install stays on 127.0.0.1", async (t) => {
  for (const firstStart of [(dir) => migrateListenHost(dir, { env: {} }), (dir) => runConfig({ args: ["get", "host"], dataDir: dir, implementation: noService, env: {}, log: () => {} })]) {
    const dir = await tmp();
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    await firstStart(dir);
    // What the server writes during that first start.
    await fs.writeFile(path.join(dir, "instance-id"), "x");
    await fs.writeFile(path.join(dir, "profiles.json"), "{}");
    assert.equal(await migrateListenHost(dir, { env: {} }), false);
    assert.equal(resolveServerConfig({ file: await readServerConfig(dir), env: {} }).host, "127.0.0.1");
  }
});
