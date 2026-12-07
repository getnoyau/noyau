// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { planRoutes } from "./plans.js";

async function serve(t, deps) {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-profile") || "alex" };
    if (request.get("x-agent")) request.agentSessionId = request.get("x-agent");
    next();
  });
  app.use("/api/plans", planRoutes(deps));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  return async (method, url, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
}

test("plan routes: owner only, project and full-access checks before the service runs", async (t) => {
  const calls = [];
  const plans = {
    list: (profileId) => [{ id: "plan-1", profileId }],
    owned: () => ({ schedule: { mode: "now", autonomous: true } }),
    propose: async (profileId, input) => { calls.push(["propose", profileId, input]); return { id: "plan-2" }; },
    update: async (profileId, id, body) => { calls.push(["update", id, body]); return { id }; },
    launch: async (profileId, id, options) => { calls.push(["launch", id, options]); return { id, state: "running" }; },
    setPaused: async (profileId, id, paused) => ({ id, paused }),
    retryPart: async (profileId, id, partId, body) => ({ id, partId, body }),
    cancel: async () => ({ plan: { state: "cancelled" } }),
    remove: async () => ({ removed: true }),
  };
  const call = await serve(t, {
    plans, planEngines: async () => [{ id: "claude", available: true }],
    canFullAccess: (profileId) => profileId === "alex",
    projectVisible: (profileId, projectId) => projectId !== "hidden",
    projectWritable: (profileId, projectId) => projectId !== "readonly",
  });
  const listed = await call("GET", "/api/plans");
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.engines, [{ id: "claude", available: true }]);
  assert.equal((await call("GET", "/api/plans", null, { "x-agent": "s1" })).status, 403);
  assert.equal((await call("POST", "/api/plans/propose", { text: "x", projectId: "hidden" })).status, 404);
  assert.equal((await call("POST", "/api/plans/propose", { text: "x", projectId: "readonly" })).status, 403);
  const proposed = await call("POST", "/api/plans/propose", { text: "ship it", projectId: "p1" });
  assert.equal(proposed.status, 201);
  assert.deepEqual(calls.at(-1), ["propose", "alex", { text: "ship it", projectId: "p1", title: undefined }]);
  assert.equal((await call("POST", "/api/plans/plan-1/launch", {}, { "x-profile": "sam" })).status, 403);
  assert.equal((await call("PATCH", "/api/plans/plan-1", { schedule: { autonomous: true } }, { "x-profile": "sam" })).status, 403);
  const launched = await call("POST", "/api/plans/plan-1/launch", { schedule: { mode: "window", start: "23:00", end: "07:00" } });
  assert.equal(launched.body.plan.state, "running");
  assert.deepEqual((await call("POST", "/api/plans/plan-1/parts/pa/retry", { engine: "codex" })).body.plan, { id: "plan-1", partId: "pa", body: { engine: "codex" } });
  assert.deepEqual((await call("POST", "/api/plans/plan-1/pause")).body.plan, { id: "plan-1", paused: true });
  assert.deepEqual((await call("DELETE", "/api/plans/plan-1")).body, { removed: true });
});
