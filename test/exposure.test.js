// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { WebSocketServer } from "ws";
import { checkAccess, nativeUrlProblem, securityAudit, vpnAddresses } from "../apps/server/exposure.js";
import { probeSocket, registerExposureProbe, registerExposureRoutes } from "../apps/server/exposure-routes.js";
import { migrateListenHost, parseServerValue, readServerConfig, resolveServerConfig, writeServerConfig } from "../apps/server/server-config.js";
import { onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "noyau-exposure-"));
const base = resolveServerConfig({ file: {}, env: {} });
const INSTANCE = "0123456789abcdef0123456789abcdef";

// Test local authority and certificate for 127.0.0.1 / localhost, like server/local-tls.js.
async function localAuthority() {
  const dir = await tmp();
  const file = (name) => path.join(dir, name);
  const run = (args) => execFileSync("openssl", args, { stdio: "ignore" });
  run(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", file("ca.key"), "-out", file("ca.pem"), "-days", "2", "-subj", "/CN=Test CA"]);
  run(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", file("key.pem"), "-out", file("csr.pem"), "-subj", "/CN=localhost"]);
  await fs.writeFile(file("ext"), "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n");
  run(["x509", "-req", "-in", file("csr.pem"), "-CA", file("ca.pem"), "-CAkey", file("ca.key"), "-CAcreateserial", "-out", file("cert.pem"), "-days", "2", "-sha256", "-extfile", file("ext")]);
  const read = (name) => fs.readFile(file(name), "utf8");
  return { ca: await read("ca.pem"), cert: await read("cert.pem"), key: await read("key.pem") };
}

// Mini Noyau: HTTP and WebSocket probe, possibly behind a trusted proxy.
function noyauApp({ trustProxy = null } = {}) {
  const app = express();
  if (trustProxy) app.set("trust proxy", trustProxy);
  registerExposureProbe(app, { instanceId: INSTANCE });
  const sockets = new WebSocketServer({ noServer: true });
  const attach = (server) => server.on("upgrade", (request, socket, head) => {
    if (request.url === "/ws/exposure-probe") probeSocket(sockets, request, socket, head, INSTANCE);
    else socket.destroy();
  });
  return { app, attach };
}

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });

// Minimal reverse proxy (HTTPS in front, HTTP behind): X-Forwarded-*, and Upgrade if `websocket`.
function reverseProxy({ tlsOptions, target, websocket = true, forwardHeaders = true }) {
  const forwarded = (request) => forwardHeaders ? { "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": request.headers.host } : {};
  const server = https.createServer(tlsOptions, (request, response) => {
    const upstream = http.request({ host: "127.0.0.1", port: target, path: request.url, method: request.method, headers: { ...request.headers, ...forwarded(request) } }, (reply) => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
    });
    request.pipe(upstream);
  });
  server.on("upgrade", (request, socket, head) => {
    if (!websocket) { socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
    const upstream = net.connect(target, "127.0.0.1", () => {
      const headers = { ...request.headers, ...forwarded(request) };
      upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join("\r\n")}\r\n\r\n`);
      upstream.write(head);
      upstream.pipe(socket); socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
  });
  return server;
}

const byId = (result) => Object.fromEntries(result.checks.map((check) => [check.id, check]));

test("server-config: exposure mode, built-in certificate and legacy proxy config", () => {
  assert.equal(parseServerValue("exposure", "Tunnel"), "tunnel");
  assert.throws(() => parseServerValue("exposure", "ouvert"), /unknown mode/);
  assert.equal(parseServerValue("tls-cert", "/etc/noyau/../noyau/fullchain.pem"), "/etc/noyau/fullchain.pem");
  assert.equal(parseServerValue("tls-key", "~/certs/privkey.pem"), path.join(os.homedir(), "certs/privkey.pem"));
  assert.throws(() => parseServerValue("tls-cert", "certs/fullchain.pem"), /absolute path is required/);
  assert.equal(base.exposure, "local");
  assert.equal(resolveServerConfig({ file: { behindProxy: true }, env: {} }).exposure, "proxy");
  assert.equal(resolveServerConfig({ file: {}, env: { NOYAU_EXPOSURE: "vpn" } }).source.exposure, "env:NOYAU_EXPOSURE");
});

test("nativeUrlProblem: the app requires an HTTPS origin without a path", () => {
  assert.equal(nativeUrlProblem("https://noyau.example.com"), null);
  assert.match(nativeUrlProblem("http://noyau.example.com"), /https/);
  assert.match(nativeUrlProblem("https://example.com/noyau"), /without a path/);
  assert.match(nativeUrlProblem("pas une url"), /Invalid/);
});

test("vpnAddresses recognizes common VPNs and any 100.64/10 address, never Docker nor the local network", () => {
  const v4 = (address) => [{ family: "IPv4", address, internal: false }];
  const list = vpnAddresses({
    eth0: v4("192.168.1.5"), docker0: v4("172.17.0.1"), "br-1a2b": v4("100.70.0.1"), lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
    ztabcdef12: v4("10.147.17.4"), wt0: v4("100.92.3.4"), nebula1: v4("192.168.100.2"), tun0: v4("10.8.0.6"), utun4: v4("10.6.0.2"),
    "ZeroTier One [8056c2e21c]": v4("10.147.18.4"), "OpenVPN TAP-Windows6": v4("10.9.0.6"), nordlynx: v4("10.5.0.2"), headscale: v4("100.64.1.9"),
  });
  assert.deepEqual(list.map((item) => [item.kind, item.address]), [
    ["zerotier", "10.147.17.4"], ["netbird", "100.92.3.4"], ["nebula", "192.168.100.2"], ["openvpn", "10.8.0.6"], ["vpn", "10.6.0.2"],
    ["zerotier", "10.147.18.4"], ["openvpn", "10.9.0.6"], ["wireguard", "10.5.0.2"], ["vpn", "100.64.1.9"],
  ]);
});

test("securityAudit: warns as soon as Noyau is exposed without a VPN", () => {
  const levels = (items) => Object.fromEntries(items.map((item) => [item.id, item.level]));
  const local = levels(securityAudit({ mode: "local", config: base, auth: { signup: "open" } }));
  assert.deepEqual(local, { scope: "ok", throttle: "ok" });
  assert.equal(levels(securityAudit({ mode: "vpn", config: base, auth: { signup: "open" } })).signup, undefined);
  const exposed = securityAudit({ mode: "tunnel", config: { ...base, publicUrl: "http://noyau.example.com" }, auth: { signup: "open", picker: true }, admins: [{ name: "Admin", passkeys: 0 }] });
  const map = levels(exposed);
  assert.equal(map["public-url"], "danger");
  assert.equal(map.signup, "danger");
  assert.equal(map.picker, "warn");
  assert.equal(map.passkey, "warn");
  assert.equal(map.access, "warn");
  assert.match(exposed.find((item) => item.id === "throttle").text, /real visitor IP/);
  const safe = levels(securityAudit({ mode: "proxy", config: { ...base, publicUrl: "https://noyau.example.com" }, auth: { signup: "closed" }, admins: [{ name: "Admin", passkeys: 1 }] }));
  assert.deepEqual([safe.signup, safe.passkey, safe["public-url"]], ["ok", "ok", undefined]);
  assert.equal(levels(securityAudit({ mode: "direct", config: { ...base, publicUrl: "https://noyau.example.com" }, auth: { signup: "approval" } })).signup, "warn");
});

test("checkAccess over plain HTTP: access and WebSocket OK, certificate and cookie failing", async () => {
  const { app, attach } = noyauApp();
  const server = http.createServer(app);
  attach(server);
  const port = await listen(server);
  try {
    const result = await checkAccess(`http://127.0.0.1:${port}`, { instanceId: INSTANCE, timeoutMs: 3000 });
    const checks = byId(result);
    assert.equal(checks.reach.ok, true);
    assert.equal(checks.certificate.ok, false);
    assert.equal(checks.cookie.ok, false);
    assert.equal(checks.websocket.ok, true);
    assert.equal(result.ok, false);
    const wrong = await checkAccess(`http://127.0.0.1:${port}`, { instanceId: "f".repeat(32), timeoutMs: 3000 });
    assert.match(byId(wrong).reach.detail, /different Noyau server/);
  } finally { await close(server); }
});

test("checkAccess behind a reverse proxy: headers forwarded, real address, WebSocket relayed", async () => {
  const authority = await localAuthority();
  const { app, attach } = noyauApp({ trustProxy: ["loopback"] });
  const backend = http.createServer(app);
  attach(backend);
  const backendPort = await listen(backend);
  const proxy = reverseProxy({ tlsOptions: { cert: authority.cert, key: authority.key }, target: backendPort });
  const proxyPort = await listen(proxy);
  const broken = reverseProxy({ tlsOptions: { cert: authority.cert, key: authority.key }, target: backendPort, websocket: false, forwardHeaders: false });
  const brokenPort = await listen(broken);
  try {
    const good = await checkAccess(`https://localhost:${proxyPort}`, { instanceId: INSTANCE, localCa: authority.ca, mode: "proxy", behindProxy: true, timeoutMs: 3000 });
    const checks = byId(good);
    assert.equal(checks.proxy.ok, true, checks.proxy.detail);
    assert.match(checks.proxy.detail, /203\.0\.113\.9/);
    assert.equal(checks.websocket.ok, true, checks.websocket.detail);
    assert.equal(checks.cookie.ok, true);
    const bad = byId(await checkAccess(`https://localhost:${brokenPort}`, { instanceId: INSTANCE, localCa: authority.ca, mode: "proxy", behindProxy: true, timeoutMs: 3000 }));
    assert.equal(bad.proxy.ok, false);
    assert.match(bad.proxy.detail, /X-Forwarded-Proto/);
    assert.equal(bad.websocket.ok, false);
    // Proxy present but Noyau not in proxy mode: the check says so.
    const unaware = byId(await checkAccess(`https://localhost:${proxyPort}`, { instanceId: INSTANCE, localCa: authority.ca, mode: "local", behindProxy: false, timeoutMs: 3000 }));
    assert.equal(unaware.proxy.ok, true);
  } finally { await Promise.all([close(proxy), close(broken), close(backend)]); }
});

test("/api/exposure routes: admin only, tunnel mode requires the URL and enables the proxy", async () => {
  const dir = await tmp();
  let admin = true;
  const app = express();
  app.use(express.json());
  const running = resolveServerConfig({ file: {}, env: {} });
  registerExposureRoutes(app, {
    isAdmin: () => admin, dataDir: dir, running, instanceId: INSTANCE, env: {},
    remote: async () => ({ tailscale: { installed: false, ips: [] }, wireguard: { installed: false }, cloudflare: { installed: true } }),
    lan: () => ["192.168.1.5"], run: async () => ({ stdout: "{}" }),
    security: () => ({ auth: { signup: "closed" }, admins: [{ name: "Admin", passkeys: 0 }] }),
    check: async (url, options) => ({ url, ok: true, checks: [], options }),
  });
  const server = http.createServer(app);
  const port = await listen(server);
  const call = async (method, url, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  try {
    const first = await call("GET", "/api/exposure");
    assert.equal(first.body.mode, "local");
    assert.equal(first.body.phone.url, "https://192.168.1.5:4243");
    assert.equal(first.body.phone.nativeProblem, null);
    assert.equal((await call("PUT", "/api/exposure", { mode: "tunnel" })).status, 400);
    assert.equal((await call("PUT", "/api/exposure", { mode: "ouvert" })).status, 400);
    const tunnel = await call("PUT", "/api/exposure", { mode: "tunnel", publicUrl: "https://noyau.example.com" });
    assert.equal(tunnel.status, 200);
    assert.equal(tunnel.body.mode, "tunnel");
    assert.equal(tunnel.body.config.behindProxy, true);
    assert.equal(tunnel.body.restartRequired, true);
    assert.equal(tunnel.body.phone.url, "https://noyau.example.com");
    assert.ok(tunnel.body.security.some((item) => item.id === "passkey" && item.level === "warn"));
    const checked = await call("POST", "/api/exposure/check", {});
    assert.equal(checked.body.url, "https://noyau.example.com");
    assert.equal(checked.body.options.instanceId, INSTANCE);
    assert.equal((await call("PUT", "/api/exposure", { mode: "direct", tlsCert: "/inexistant/fullchain.pem", tlsKey: "/inexistant/privkey.pem" })).status, 400);
    const local = await call("PUT", "/api/exposure", { mode: "local" });
    assert.deepEqual([local.body.config.behindProxy, local.body.config.publicUrl], [false, ""]);
    admin = false;
    assert.equal((await call("GET", "/api/exposure")).status, 403);
    assert.equal((await call("POST", "/api/exposure/check", {})).status, 403);
  } finally { await close(server); }
});

test("probe: behind a trusted proxy, Noyau sees the visitor's address and protocol", async () => {
  const { app } = noyauApp({ trustProxy: ["loopback"] });
  const server = http.createServer(app);
  const port = await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/exposure/probe`, { headers: { "x-forwarded-for": "198.51.100.4", "x-forwarded-proto": "https", "x-forwarded-host": "noyau.example.com" } });
    const body = await response.json();
    assert.deepEqual(body.seen, { secure: true, protocol: "https", host: "noyau.example.com", forwarded: true, ip: "198.51.100.4" });
    assert.match(response.headers.get("set-cookie"), /noyau_probe=1; HttpOnly; SameSite=Strict; .*Secure/);
  } finally { await close(server); }
});

test("/api/exposure routes: choosing a mode opens listening by default; proxy cancels the inherited 0.0.0.0, never an admin choice", async (t) => {
  const setup = async (config, marker) => {
    const dir = await tmp();
    onTeardown(t, () => removeTempDir(dir));
    if (marker) { await fs.writeFile(path.join(dir, "instance-id"), "x"); await migrateListenHost(dir, { env: {} }); }
    if (config) await writeServerConfig(dir, config);
    const app = express();
    app.use(express.json());
    registerExposureRoutes(app, {
      isAdmin: () => true, dataDir: dir, running: resolveServerConfig({ file: await readServerConfig(dir), env: {} }), instanceId: INSTANCE, env: {},
      remote: async () => ({ tailscale: { installed: false, ips: [] }, wireguard: { installed: false }, cloudflare: { installed: false } }),
      lan: () => [], run: async () => ({ stdout: "{}" }), security: () => ({ auth: { signup: "closed" }, admins: [] }),
    });
    const server = http.createServer(app);
    const port = await listen(server);
    onTeardown(t, () => close(server));
    const put = async (body) => (await fetch(`http://127.0.0.1:${port}/api/exposure`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    return { dir, put };
  };
  const fresh = await setup(null, false);
  assert.equal((await fresh.put({ mode: "vpn" })).config.host, "0.0.0.0");
  const pinned = await setup({ host: "127.0.0.1" }, false);
  assert.equal((await pinned.put({ mode: "vpn" })).config.host, "127.0.0.1");
  const legacy = await setup(null, true);
  assert.equal((await legacy.put({ mode: "proxy", publicUrl: "https://noyau.example.com" })).config.host, "127.0.0.1");
  assert.equal((await readServerConfig(legacy.dir)).host, undefined);
  const explicit = await setup({ host: "0.0.0.0" }, false);
  assert.equal((await explicit.put({ mode: "proxy", publicUrl: "https://noyau.example.com" })).config.host, "0.0.0.0");
});
