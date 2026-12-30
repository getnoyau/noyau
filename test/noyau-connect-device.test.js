// SPDX-License-Identifier: AGPL-3.0-only
// A real server behind the Noyau Connect tunnel, reached by the app's own encrypted client: a new phone waits, a known phone
// and an open session keep working, and the access key opens nothing.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { hasTmux, request, startServer } from "../apps/server/test-support/real-server.js";
import { CookieJar, E2eClient } from "../packages/shared/noyau-home-e2e-channel.js";
import { startRelay } from "./support/fake-relay.js";

const HOST = "box.home.localhost";
const PASSWORD = "motdepasse-test-1";

test("the installed app through Noyau Connect", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  const relay = startRelay({ publicHost: HOST });
  const relayPort = await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", () => resolve(relay.server.address().port)));
  t.after(() => new Promise((resolve) => { relay.server.close(resolve); relay.server.closeAllConnections(); relay.state.tunnel?.terminate(); }));
  const server = await startServer(t, {
    env: { NOYAU_HOME_RELAY: `http://127.0.0.1:${relayPort}` },
    prepare: async ({ data }) => {
      await fs.mkdir(path.join(data, "noyau-home"), { recursive: true });
      await fs.writeFile(path.join(data, "noyau-home", "state.json"), JSON.stringify({ version: 1, enabled: true, instanceId: "ins_abcdefghijklmnopqrst", url: `https://${HOST}` }));
    },
  });
  for (let index = 0; index < 100 && !relay.state.tunnel; index += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(relay.state.tunnel, "tunnel online");

  // As in the installed app: a pinned channel, its own cookie jar, and the token it stored when it signed in.
  const phone = ({ token = null, jar = new CookieJar() } = {}) => {
    const app = { token, jar };
    const client = new E2eClient({ origin: `https://${HOST}`, WebSocketImpl: relay.state.WebSocket, pins: { value: "", get() { return this.value; }, set(value) { this.value = value; } }, jar, appOrigin: "capacitor://localhost", decorate: (headers) => (app.token ? [...headers, ["authorization", `Bearer ${app.token}`]] : headers), onState: () => {} });
    t.after(() => client.close());
    app.call = async (method, url, json) => { const response = await client.fetch(url, { method, headers: { "content-type": "application/json" }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: response.status, data: await response.json().catch(() => null) }; };
    return app;
  };
  const credentials = { identifier: "sam", password: PASSWORD, remember: true };

  const fresh = phone();
  const waiting = await fresh.call("POST", "/api/auth", credentials);
  assert.deepEqual([waiting.status, waiting.data.status, waiting.data.token], [202, "approval", undefined]);
  assert.equal(waiting.data.address, "198.51.100.x", "the visitor of the relay, not this computer");
  const { requests: [entry] } = (await server.sam("GET", "/api/auth/device-requests")).data;
  assert.equal(entry.code, waiting.data.code);
  assert.equal((await server.sam("POST", "/api/auth/device-requests/answer", { json: { id: entry.id, approve: true } })).status, 200);
  const opened = await fresh.call("POST", "/api/auth/device-approval", { request: waiting.data.request });
  assert.equal(opened.data.status, "approved");
  assert.ok(opened.data.token, "the app receives its session token");

  fresh.token = opened.data.token;
  const restarted = phone({ token: fresh.token, jar: fresh.jar });
  assert.equal((await restarted.call("GET", "/api/auth/session")).data.token, fresh.token, "an app started again is still signed in");
  assert.equal((await restarted.call("GET", "/api/sessions")).status, 200);
  assert.equal((await restarted.call("POST", "/api/logout")).status, 200);
  restarted.token = null;
  const back = await restarted.call("POST", "/api/auth", credentials);
  assert.equal(back.status, 200, "a known phone signs in with its password alone");
  assert.ok(back.data.token);

  // An app signed in before this version: a registered session without a device number, no cookie.
  const older = await request(server.port, "", "POST", "/api/auth", { json: credentials });
  await server.stop();
  const file = path.join(server.data, "login-sessions.json");
  const sessions = JSON.parse(await fs.readFile(file, "utf8"));
  for (const session of Object.values(sessions)) delete session.deviceId;
  await fs.writeFile(file, JSON.stringify(sessions));
  await fs.rm(path.join(server.data, "known-devices.json"));
  relay.state.tunnel = null;
  await server.start();
  for (let index = 0; index < 100 && !relay.state.tunnel; index += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  const before = phone({ token: older.data.token });
  assert.equal((await before.call("GET", "/api/auth/session")).status, 200, "signed in before the update, still signed in");
  assert.equal((await before.call("GET", "/api/sessions")).status, 200);
  before.token = null;
  assert.equal((await before.call("POST", "/api/auth", credentials)).status, 200, "and known from then on");

  const holder = phone({ token: server.master });
  const refused = await holder.call("GET", "/api/profiles");
  assert.equal(refused.status, 401);
  assert.match(refused.data.error, /Sign in, or use an API token/);
  assert.equal((await holder.call("GET", "/api/auth/session")).status, 401);
  assert.equal((await phone().call("GET", "/version.json")).data.version, undefined);
});
