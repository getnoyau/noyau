// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { MissionBrowsers } from "./manager.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { closeServer, onTeardown, removeTempDir } from "../test-support/teardown.js";

async function tmpDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mission-browser-"));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  return server.address().port;
}

test("routes: only the owner and the agent itself reach the mission browser", async (t) => {
  const dir = await tmpDir(t);
  const store = new Map([["own-agent", { profileId: "owner" }], ["guest-agent", { profileId: "guest" }], ["key-agent", { profileId: "owner" }]]);
  const missionBrowsers = new MissionBrowsers({ dataDir: dir, launch: async () => { throw new Error("not launched in this test"); } });
  onTeardown(t, () => missionBrowsers.closeAll());
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: request.get("x-profile") || "owner" };
    if (request.get("x-agent")) request.agentSessionId = request.get("x-agent");
    if (request.get("x-api-token")) request.apiTokenId = "token";
    next();
  });
  app.use(missionBrowserRoutes({ missionBrowsers, primaryProfileId: "owner", profileUploadDir: () => dir, sessionVisible: () => true, store, isCreatingKey: (id) => id === "key-agent" }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const port = await listen(t, app);
  const get = (url, headers = {}) => fetch(`http://127.0.0.1:${port}${url}`, { headers });
  assert.equal((await get("/api/sessions/own-agent/browser")).status, 200);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-agent": "own-agent" })).status, 200);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-agent": "other-agent" })).status, 403);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-profile": "guest" })).status, 403);
  assert.equal((await get("/api/sessions/own-agent/browser", { "x-api-token": "1" })).status, 403);
  assert.equal((await get("/api/sessions/guest-agent/browser", { "x-profile": "guest" })).status, 403);
  assert.equal((await get("/api/sessions/missing-agent/browser")).status, 404);
  assert.equal((await get("/api/sessions/own-agent/browser/read")).status, 404);
  assert.equal((await get("/api/sessions/own-agent/browser/recordings/..%2Fx")).status, 404);
  // While an agent creates a key, no picture of its page: 409 before anything else, whereas another agent gets "not open".
  assert.equal((await get("/api/sessions/key-agent/browser/screenshot", { "x-agent": "key-agent" })).status, 409);
  for (const route of ["frame", "stream"]) assert.equal((await get(`/api/sessions/key-agent/browser/${route}`, { "x-agent": "key-agent" })).status, 409, route);
  assert.equal((await get("/api/sessions/own-agent/browser/screenshot", { "x-agent": "own-agent" })).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/sessions/key-agent/browser/recordings`, { method: "POST" })).status, 409);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/sessions/key-agent/browser/annotations`, { method: "POST" })).status, 409);
});
