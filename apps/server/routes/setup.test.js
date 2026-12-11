// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { setupProgressRoutes } from "./setup.js";

function app(profileId) {
  const values = new Map();
  const featureStore = { get: (key) => values.get(key), set: async (key, value) => { values.set(key, value); } };
  const server = express();
  server.use(express.json());
  server.use((request, _response, next) => { request.profile = profileId ? { id: profileId() } : null; next(); });
  server.use(setupProgressRoutes({ featureStore, isAdminRequest: () => true }));
  return server.listen(0);
}

test("tour seen: remembered on the server for each profile", async () => {
  let who = "alice";
  const server = app(() => who);
  const base = `http://127.0.0.1:${server.address().port}/api/setup/tour-seen`;
  try {
    assert.deepEqual(await (await fetch(base)).json(), { seen: false });
    assert.equal((await fetch(base, { method: "POST" })).status, 200);
    assert.deepEqual(await (await fetch(base)).json(), { seen: true });
    who = "bob";
    assert.deepEqual(await (await fetch(base)).json(), { seen: false });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
