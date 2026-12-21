// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { linkedEnvironmentsRoutes } from "./linked-environments-routes.js";

test("handing a conversation to a linked environment reads the agents of this machine", async (t) => {
  const app = express();
  app.use(express.json());
  app.use(linkedEnvironmentsRoutes({
    store: { getRaw: () => ({ url: "http://10.0.0.2:4242" }), tokenFor: () => "" },
    isPrimary: () => true,
    sessionHandover: { prompt: async () => ({ prompt: "" }) },
    sessionStore: { get: () => null },
    tmux: { list: async () => [] },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}/env/handoff`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "gone" }) });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Agent not found." });
});
