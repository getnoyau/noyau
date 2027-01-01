// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createRemoteControl } from "./remote-control.js";
import { remoteControlRoutes } from "./routes/remote-control.js";

const v4 = (address, internal = false) => ({ family: "IPv4", address, internal });
const interfaces = { lo: [v4("127.0.0.1", true)], virbr0: [v4("192.168.122.1")], tun0: [v4("100.90.1.2")], eth0: [v4("192.168.1.20")], wan: [v4("203.0.113.7")] };

async function setup(t, { answers = true } = {}) {
  const dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-remote-"));
  t.after(() => fs.rm(dataDirectory, { recursive: true, force: true }));
  return createRemoteControl({ dataDirectory, interfaces: () => interfaces, answers: async () => answers });
}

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
