// SPDX-License-Identifier: AGPL-3.0-only
// "All my agents": one setting of the computer owner, and what it never covers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";
import { screenPermission } from "./permission.js";

const ALL = { allAgents: true };
const allows = (entry, project, options = ALL) => screenPermission(entry, project, "owner", options);

test("the agent's own setting comes first, then the project, then All my agents", () => {
  assert.equal(allows({}, null, {}), null);
  assert.equal(allows({}, null), "all");
  assert.equal(allows({ screenControl: true }, { screenControl: true }), "agent");
  assert.equal(allows({}, { screenControl: true }), "project");
  assert.equal(allows({}, { screenControl: false }), "all");
});

test("All my agents never covers a stopped agent, a shell or another member's agent", () => {
  assert.equal(allows({ screenControl: false }, null), null);
  assert.equal(allows({ screenControl: false }, { screenControl: true }), null);
  assert.equal(allows({ assistant: "shell" }, null), null);
  assert.equal(allows({ profileId: "guest" }, null), null);
  assert.equal(allows(null, null), null);
});

async function serve(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-all-"));
  const entries = { own: { name: "Own", screenControl: true }, covered: { name: "Covered" }, project: { name: "Project", projectId: "shop" }, stopped: { name: "Stopped", screenControl: false } };
  const projects = { shop: { name: "Shop", screenControl: true } };
  const setting = { master: true, allAgents: false };
  const closed = [];
  const permissionOf = (id) => screenPermission(entries[id], projects[entries[id]?.projectId], "owner", { allAgents: setting.allAgents });
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, getMode: () => "autonomous", isMasterOn: () => setting.master, canRequest: (id) => entries[id]?.screenControl !== false, isEnabled: (id) => Boolean(permissionOf(id)),
    pick: () => ({ reason: null, driver: { open: async () => {}, size: async () => ({ widthPx: 100, heightPx: 100 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), releaseAll: async () => {}, close: () => closed.push(true), isPasswordFocused: async () => false, windows: async () => [], press: async () => {} } }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.agentSessionId = request.headers["x-agent"] || undefined;
    request.apiTokenId = request.headers["x-token"] || undefined;
    request.profile = { id: request.headers["x-profile"] || "owner" };
    next();
  });
  app.use(screenControlRoutes({
    screenControl: manager, store: { get: (id) => entries[id] || null }, projects: { get: (id) => projects[id] }, primaryProfileId: "owner", sessionVisible: () => true, permissionOf,
    setEnabled: async (id, isEnabled) => { entries[id].screenControl = isEnabled; }, setProjectEnabled: async () => {},
    isAllAgents: () => setting.allAgents, setAllAgents: async (isEnabled) => { setting.allAgents = isEnabled; }, setMaster: async (isEnabled) => { setting.master = isEnabled; },
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    await manager.closeAll();
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const call = async (method, url, { headers = {}, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const put = (enabled, headers) => call("PUT", "/api/screen-control/all-agents", { headers, body: { enabled } });
  const press = (id) => call("POST", `/api/sessions/${id}/screen/action`, { headers: { "x-agent": id }, body: { type: "press", key: "Enter" } });
  return { call, put, press, manager, setting, closed, entries };
}

test("only the computer owner, signed in, changes All my agents: never an agent, a token or a member", async (t) => {
  const { put, setting, call } = await serve(t);
  for (const headers of [{ "x-agent": "covered" }, { "x-token": "full-token" }, { "x-profile": "guest" }]) assert.equal((await put(true, headers)).status, 403);
  assert.equal(setting.allAgents, false);
  assert.equal((await put(true)).body.allAgents, true);
  assert.equal((await call("GET", "/api/screen-control")).body.computer.allAgents, true);
});
