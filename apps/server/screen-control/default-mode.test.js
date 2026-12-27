// SPDX-License-Identifier: AGPL-3.0-only
// The owner's default mode: what an agent with no choice of its own gets on the screen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { quietState } from "../backup/restore.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";

async function serve(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-mode-"));
  const entries = { plain: { name: "Plain" }, careful: { name: "Careful" }, free: { name: "Free" } };
  const own = { careful: "supervised", free: "autonomous" };
  const setting = { defaultMode: undefined };
  const keys = [];
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, isEnabled: () => true, getMode: (id) => own[id], saveMode: (id, mode) => { own[id] = mode; }, getDefaultMode: () => setting.defaultMode,
    pick: () => ({ reason: null, driver: { open: async () => {}, size: async () => ({ widthPx: 100, heightPx: 100 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false, windows: async () => [], press: async (key) => keys.push(key) } }),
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
    screenControl: manager, store: { get: (id) => entries[id] || null }, projects: { get: () => null }, primaryProfileId: "owner", sessionVisible: () => true,
    setEnabled: async () => {}, setProjectEnabled: async () => {}, getDefaultMode: () => manager.defaultMode(), setDefaultMode: async (mode) => { setting.defaultMode = mode; },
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
  const put = (mode, headers) => call("PUT", "/api/screen-control/default-mode", { headers, body: { mode } });
  const press = (id) => call("POST", `/api/sessions/${id}/screen/action`, { headers: { "x-agent": id }, body: { type: "press", key: "Enter" } });
  return { call, put, press, manager, setting, own, keys };
}

test("Supervised unless the owner changes it; an agent's own choice wins both ways", async (t) => {
  const { manager, setting } = await serve(t);
  assert.deepEqual(["plain", "careful", "free"].map((id) => manager.modeOf(id)), ["supervised", "supervised", "autonomous"]);
  setting.defaultMode = "autonomous";
  assert.deepEqual(["plain", "careful", "free"].map((id) => manager.modeOf(id)), ["autonomous", "supervised", "autonomous"]);
});

test("only the computer owner, signed in, changes the default mode", async (t) => {
  const { put, call, setting } = await serve(t);
  for (const headers of [{ "x-agent": "plain" }, { "x-token": "full-token" }, { "x-profile": "guest" }]) assert.equal((await put("autonomous", headers)).status, 403);
  assert.equal(setting.defaultMode, undefined);
  assert.equal((await call("GET", "/api/screen-control")).body.computer.defaultMode, "supervised");
  assert.equal((await put("yolo")).status, 400);
  assert.equal((await put("autonomous")).body.defaultMode, "autonomous");
  assert.equal((await call("GET", "/api/screen-control")).body.computer.defaultMode, "autonomous");
});

test("an open screen follows the default at once, unless its agent chose; nothing is saved as the agent's choice", async (t) => {
  const { put, press, own, keys } = await serve(t);
  assert.match((await press("plain")).body.error, /show your plan first/);
  await put("autonomous");
  assert.equal((await press("plain")).status, 200);
  assert.equal(keys.length, 1);
  assert.equal(own.plain, undefined);
  await put("supervised");
  assert.match((await press("plain")).body.error, /show your plan first/);
});

test("in the Autonomous default a sign-in, a payment or a post still waits for its card", async (t) => {
  const { put, call } = await serve(t);
  await put("autonomous");
  for (const kind of ["sign-in", "pay", "publish", "delete"]) {
    const asked = await call("POST", "/api/sessions/plain/screen/confirm", { headers: { "x-agent": "plain" }, body: { kind, summary: "Do it" } });
    assert.equal(asked.body.status, "pending", kind);
    await call("DELETE", `/api/sessions/plain/screen/confirm/${asked.body.id}`, { headers: { "x-agent": "plain" } });
  }
});

test("after a restore, computer control, All my agents and the default mode start off; the rest is kept", () => {
  const features = { modules: { a: true }, computerControl: { enabled: true, allAgents: true, defaultMode: "autonomous" }, computerControlModes: { x: "autonomous" } };
  assert.deepEqual(quietState("features.json", features), { modules: { a: true }, computerControl: {}, computerControlModes: { x: "autonomous" } });
  assert.deepEqual(quietState("features.json", { modules: {} }), { modules: {} });
});
