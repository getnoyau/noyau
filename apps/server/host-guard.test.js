// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import WebSocket, { WebSocketServer } from "ws";
import { createHostPolicy, gateHosts, hostName, parseHostList, startHostGate } from "./host-guard.js";
import { startServer } from "./test-support/real-server.js";

test("Host: IP addresses, localhost, machine, *.ts.net, public URL and added names accepted; the rest refused", () => {
  let extra = [];
  const allowed = createHostPolicy({ publicUrl: "https://noyau.example.com", machine: "Atelier", extra: () => extra });
  for (const host of ["127.0.0.1:4242", "192.168.1.20", "100.64.0.3:4243", "[::1]:4242", "::1", "localhost:4242", "app.localhost", "atelier", "atelier.local:4242", "pc.tail1234.ts.net", "noyau.example.com", "NOYAU.EXAMPLE.COM.", ""]) {
    assert.equal(allowed(host), true, host);
  }
  for (const host of ["evil.example", "127.0.0.1.evil.example", "localhost.evil.example", "ts.net.evil.example", "example.com", "atelier.evil"]) assert.equal(allowed(host), false, host);
  extra = parseHostList("mon-nas.maison, *.interne.example");
  assert.equal(allowed("mon-nas.maison:4242"), true);
  assert.equal(allowed("noyau.interne.example"), true);
  assert.equal(allowed("interne.example"), false);
  assert.equal(hostName("[fe80::1]:80"), "fe80::1");
  assert.throws(() => parseHostList("bad name!"), { code: "INVALID_ALLOWED_HOST", message: /^Invalid hostname:/ });
  assert.throws(() => parseHostList(["http://x.example"]), { code: "INVALID_ALLOWED_HOST", message: /^Invalid hostname:/ });
});

test("preview gateway: Host checked on every request and on the WebSocket, response relayed intact", async (t) => {
  const upstream = http.createServer((request, response) => {
    response.setHeader("Set-Cookie", ["a=1", "b=2"]);
    response.end(`vu ${request.method} ${request.url}`);
  });
  const sockets = new WebSocketServer({ server: upstream });
  sockets.on("connection", (socket) => socket.send("bonjour"));
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const gate = await startHostGate({ port: 0, host: "127.0.0.1", target: upstream.address().port, allowed: createHostPolicy({ machine: "atelier" }) });
  t.after(() => { gate.close(); sockets.close(); upstream.closeAllConnections(); upstream.close(); });
  const get = (host) => new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: gate.port, path: "/page?x=1", headers: { host } }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body, cookies: response.headers["set-cookie"] }));
    }).on("error", reject);
  });
  const refused = await get("evil.example");
  assert.equal(refused.status, 421);
  assert.match(refused.body, /Accepted names/);
  const ok = await get(`127.0.0.1:${gate.port}`);
  assert.deepEqual([ok.status, ok.body, ok.cookies], [200, "vu GET /page?x=1", ["a=1", "b=2"]]);
  const socket = (host) => new Promise((resolve) => {
    const client = new WebSocket(`ws://127.0.0.1:${gate.port}/hmr`, { headers: { host } });
    client.once("message", (data) => { client.close(); resolve(String(data)); });
    client.once("unexpected-response", (_request, response) => resolve(response.statusCode));
    client.once("error", () => resolve("error"));
  });
  assert.equal(await socket("evil.example"), 421);
  assert.equal(await socket("atelier.local"), "bonjour");
});

test("real server: unknown name refused (HTTP and WebSocket), admin-added name accepted without restart", async (t) => {
  const { port, alex, sam } = await startServer(t);
  const evil = { headers: { host: `rebind.evil.example:${port}` } };
  const refused = await alex("GET", "/api/auth/session", evil);
  assert.equal(refused.status, 421);
  assert.equal((await alex("GET", "/", evil)).status, 421);
  assert.equal((await alex("GET", "/api/auth/session")).status, 200);
  const upgrade = await new Promise((resolve) => {
    const client = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal`, { headers: { host: "rebind.evil.example" }, rejectUnauthorized: false });
    client.once("unexpected-response", (_request, response) => resolve(response.statusCode));
    client.once("open", () => { client.close(); resolve("open"); });
    client.once("error", () => resolve("error"));
  });
  assert.equal(upgrade, 421);

  assert.equal((await sam("PUT", "/api/exposure/hosts", { json: { allowedHosts: ["rebind.evil.example"] } })).status, 403);
  const invalid = await alex("PUT", "/api/exposure/hosts", { json: { allowedHosts: ["pas un nom"] } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.field, "allowedHosts");
  assert.match(invalid.data.error, /^Invalid hostname:/);
  const invalidUrl = await alex("PUT", "/api/exposure", { json: { mode: "proxy", publicUrl: "not a URL" } });
  assert.equal(invalidUrl.status, 400);
  assert.match(invalidUrl.data.error, /invalid URL/);
  const saved = await alex("PUT", "/api/exposure/hosts", { json: { allowedHosts: ["noyau.maison.example", "*.vpn.example"] } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.hosts.extra, ["noyau.maison.example", "*.vpn.example"]);
  assert.ok(saved.data.hosts.automatic.includes("*.ts.net"));
  assert.equal(saved.data.restartRequired, false);
  assert.equal((await alex("GET", "/api/auth/session", { headers: { host: `noyau.maison.example:${port}` } })).status, 200);
  assert.equal((await alex("GET", "/api/auth/session", { headers: { host: "pc.vpn.example" } })).status, 200);
  assert.equal((await alex("GET", "/api/auth/session", evil)).status, 421);
});

test("preview gateway: follows the listen host and stays reachable on loopback", async (t) => {
  assert.deepEqual(gateHosts("127.0.0.1"), ["127.0.0.1"]);
  assert.deepEqual(gateHosts("localhost"), ["127.0.0.1"]);
  assert.deepEqual(gateHosts("0.0.0.0"), ["0.0.0.0"]);
  assert.deepEqual(gateHosts("::"), ["::"]);
  assert.deepEqual(gateHosts("192.168.1.20"), ["127.0.0.1", "192.168.1.20"]);
  const upstream = http.createServer((_request, response) => response.end("ok"));
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const lan = Object.values(os.networkInterfaces()).flat().find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;
  const reach = (address, port) => new Promise((resolve) => {
    http.get({ host: address, port, path: "/", headers: { host: `127.0.0.1:${port}` }, timeout: 1500 }, (response) => { response.resume(); resolve(response.statusCode); })
      .on("timeout", function () { this.destroy(); resolve("timeout"); })
      .on("error", (error) => resolve(error.code));
  });
  const local = await startHostGate({ port: 0, host: gateHosts("127.0.0.1"), target: upstream.address().port, allowed: createHostPolicy({ machine: "atelier" }) });
  t.after(() => { local.close(); upstream.closeAllConnections(); upstream.close(); });
  assert.equal(await reach("127.0.0.1", local.port), 200);
  if (lan) assert.equal(await reach(lan, local.port), "ECONNREFUSED");
  if (!lan) return;
  const pinned = await startHostGate({ port: 0, host: gateHosts(lan), target: upstream.address().port, allowed: createHostPolicy({ machine: "atelier" }) });
  t.after(() => pinned.close());
  assert.equal(await reach("127.0.0.1", pinned.port), 200);
  assert.equal(await reach(lan, pinned.port), 200);
});
