// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ReviewService } from "./reviews.js";
import { applySecretAccessDecision, SECRET_ACCESS_MS, SECRET_ACCESS_PURPOSE, secretAccessRoutes } from "./secret-access.js";

const NOW = Date.parse("2026-12-17T10:00:00Z");

function memoryStore(data = {}) {
  return { get: (id) => data[id], set: async (id, value) => { data[id] = value; }, data };
}

async function server(t, { isProtected = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "secret-access-"));
  const reviews = new ReviewService({ file: path.join(dir, "reviews.json") });
  await reviews.load();
  const notified = [];
  const app = express();
  app.use(express.json());
  app.use(secretAccessRoutes({
    reviews,
    callerProject: () => ({ projectId: "p1", agentId: "noyau-a1", name: "Builder" }),
    secretsProtected: () => isProtected,
    notify: (details) => notified.push(details),
  }));
  const listener = app.listen(0);
  t.after(async () => { listener.close(); await fs.rm(dir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${listener.address().port}/api/agent/secret-access`;
  const post = async (body) => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { reviews, notified, post };
}

test("an agent's request becomes one pending card for the owner, and asking again updates it", async (t) => {
  const { reviews, notified, post } = await server(t);
  assert.equal((await post({})).status, 400, "a reason is required");
  const first = await post({ reason: "Deploy needs the Stripe key" });
  assert.equal(first.status, 201);
  assert.equal(first.body.status, "pending");
  const again = await post({ reason: "Still need it for the deploy" });
  assert.equal(again.status, 200);
  const pending = reviews.pending("p1");
  assert.equal(pending.length, 1);
  assert.equal(pending[0].purpose, SECRET_ACCESS_PURPOSE);
  assert.equal(pending[0].createdBy.agentId, "noyau-a1");
  assert.equal(pending[0].text, "Still need it for the deploy");
  assert.equal(notified.length, 2);
});

test("no request when the project does not protect secrets", async (t) => {
  const { reviews, post } = await server(t, { isProtected: false });
  const result = await post({ reason: "x" });
  assert.equal(result.body.status, "open");
  assert.equal(reviews.pending("p1").length, 0);
});

test("approval grants an hour and restarts the agent; refusal only tells it", async () => {
  const store = memoryStore({ "noyau-a1": { name: "Builder", assistant: "claude" } });
  const restarted = [];
  const sent = [];
  const deps = { store, restart: async (id) => restarted.push(id), send: async (id, message) => sent.push([id, message]), now: NOW };
  const item = { purpose: SECRET_ACCESS_PURPOSE, status: "approved", createdBy: { agentId: "noyau-a1" } };
  assert.equal(await applySecretAccessDecision({ item, ...deps }), true);
  assert.equal(store.data["noyau-a1"].secretAccessUntil, NOW + SECRET_ACCESS_MS);
  assert.deepEqual(restarted, ["noyau-a1"]);
  assert.match(sent[0][1], /granted access/);

  store.data["noyau-a1"].secretAccessUntil = null;
  await applySecretAccessDecision({ item: { ...item, status: "rejected" }, ...deps });
  assert.equal(store.data["noyau-a1"].secretAccessUntil, null);
  assert.equal(restarted.length, 1);
  assert.match(sent[1][1], /refused/);

  assert.equal(await applySecretAccessDecision({ item: { status: "approved", createdBy: { agentId: "noyau-a1" } }, ...deps }), false, "ordinary review items are not touched");
});
