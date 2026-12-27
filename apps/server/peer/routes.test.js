// SPDX-License-Identifier: AGPL-3.0-only
// The wired server: who may manage pairings, and what the public side answers when nothing is open.
import assert from "node:assert/strict";
import test from "node:test";
import { hasTmux, request, startServer } from "../test-support/real-server.js";

test("pairings are the signed-in owner's alone, and the public side says nothing without a window", { skip: !hasTmux, timeout: 120_000 }, async (t) => {
  const server = await startServer(t);
  const master = await request(server.port, server.master, "GET", "/api/peers");
  assert.equal(master.status, 403, "not the machine key, which agents can read");
  await server.alex("POST", "/api/profiles/alex/password", { json: { password: "motdepasse-test-1" } });
  const session = await request(server.port, null, "POST", "/api/auth", { json: { profileId: "alex", password: "motdepasse-test-1" } });
  const owner = server.anyone(session.data.token);
  const status = await owner("GET", "/api/peers");
  assert.equal(status.status, 200);
  assert.deepEqual([status.data.destinations, status.data.received, status.data.window.open], [[], [], false]);
  assert.equal((await server.sam("GET", "/api/peers")).status, 403);
  const open = await request(server.port, null, "POST", "/api/peer/v1/pair/start", { json: { role: "keep" } });
  assert.equal(open.status, 403);
  const stranger = await request(server.port, null, "GET", "/api/peer/v1/repositories/abc/list?dir=index", { headers: { authorization: `Noyau-Peer ${"x".repeat(43)}` } });
  assert.ok([401, 403].includes(stranger.status), String(stranger.status));
});
