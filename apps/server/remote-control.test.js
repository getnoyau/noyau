// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { cleanAddress, createRemoteControl, directAccessAnswers, localAddress } from "./remote-control.js";
import { remoteControlRoutes } from "./routes/remote-control.js";

const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });
const interfaces = { lo: [v4("127.0.0.1", true)], virbr0: [v4("192.168.122.1")], tun0: [v4("100.90.1.2")], eth0: [v4("192.168.1.20")], wan: [v4("203.0.113.7")] };

async function setup(t, { answers = true } = {}) {
  const dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-remote-"));
  t.after(() => fs.rm(dataDirectory, { recursive: true, force: true }));
  return createRemoteControl({ dataDirectory, interfaces: () => interfaces, answers: async () => answers });
}

test("an address is an ID, a name or an IP with a port, never something that changes the link", () => {
  assert.equal(cleanAddress(" 123 456 789 "), "123456789");
  assert.equal(cleanAddress("192.168.1.20:21118"), "192.168.1.20:21118");
  assert.equal(cleanAddress("studio.local"), "studio.local");
  assert.equal(cleanAddress(""), "");
  for (const value of ["1234?password=x", "host/r@elsewhere", "a b.local", "user@host", "-abc", "x".repeat(70)]) assert.equal(cleanAddress(value), null, value);
});

test("the address another device reaches is the one in use, else the home network, else a VPN", () => {
  assert.equal(localAddress(interfaces), "192.168.1.20");
  assert.equal(localAddress(interfaces, "::ffff:100.90.1.2"), "100.90.1.2");
  assert.equal(localAddress(interfaces, "127.0.0.1"), "192.168.1.20");
  assert.equal(localAddress({ virbr0: interfaces.virbr0, wan: interfaces.wan }), "");
});

test("direct access is offered when it answers, and what the owner typed wins", async (t) => {
  const remote = await setup(t);
  assert.deepEqual(await remote.read(), { address: "192.168.1.20:21118", saved: "", isDetected: true });
  await remote.save("123 456 789");
  assert.deepEqual(await remote.read(), { address: "123456789", saved: "123456789", isDetected: false });
  await assert.rejects(remote.save("1?password=x"), { statusCode: 400 });
  await remote.save("");
  assert.equal((await remote.read()).isDetected, true);
  assert.deepEqual(await (await setup(t, { answers: false })).read(), { address: "", saved: "", isDetected: false });
});

test("the probe says whether something listens on this computer", async () => {
  const server = net.createServer((socket) => socket.end());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  assert.equal(await directAccessAnswers(port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await directAccessAnswers(port), false);
});

test("only the owner reads or changes the address: no agent, API token or other profile", async (t) => {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { Object.assign(request, JSON.parse(request.get("x-who") || "{}")); next(); });
  app.use(remoteControlRoutes({ remoteControl: await setup(t), primaryProfileId: "admin" }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const ask = (who, method = "GET", body = undefined) => fetch(`http://127.0.0.1:${server.address().port}/api/remote-control`, { method, headers: { "x-who": JSON.stringify(who), "content-type": "application/json" }, body });
  const owner = { profile: { id: "admin" } };
  for (const who of [{}, { profile: { id: "other", role: "admin" } }, { ...owner, apiTokenId: "t1" }, { ...owner, agentSessionId: "a1" }]) {
    assert.equal((await ask(who)).status, 403);
    assert.equal((await ask(who, "PUT", JSON.stringify({ address: "555666777" }))).status, 403);
  }
  assert.equal((await ask(owner)).status, 200);
  assert.equal((await (await ask(owner)).json()).saved, "");
  assert.equal((await (await ask(owner, "PUT", JSON.stringify({ address: "555666777" }))).json()).address, "555666777");
  assert.equal((await ask(owner, "PUT", JSON.stringify({ address: "a/b" }))).status, 400);
});
