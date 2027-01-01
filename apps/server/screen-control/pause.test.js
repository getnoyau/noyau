// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import express from "express";
import { ComputerBrowser } from "../computer-tab.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { SessionStore } from "../session-store.js";
import { ScreenControl } from "./manager.js";
import { screenOffAgents, storePauses } from "./pause.js";
import { screenPermission } from "./permission.js";

const AGENT = "noyau-agent-paused-0001";
const PRESS = { type: "press", key: "a" };
const screenOf = (suffix = "") => `/api/sessions/${AGENT}/screen${suffix}`;

function fakeDriver() {
  const driver = { calls: [], isScreenLocked: false, isPassword: false, touch: null };
  const record = (name) => async (...args) => { driver.calls.push([name, ...args]); };
  return Object.assign(driver, {
    open: async (onPhysicalInput) => { driver.touch = onPhysicalInput; },
    size: async () => ({ widthPx: 3840, heightPx: 2160 }),
    isLocked: async () => driver.isScreenLocked,
    capture: async (area) => { const widthPx = area?.width || 64; const heightPx = area?.height || 36; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4) }; },
    pointer: async () => ({ x: 1, y: 1 }),
    move: record("move"), button: record("button"), wheel: record("wheel"), press: record("press"),
    type: async (text, beforeEach) => { for (const char of text) { beforeEach(); driver.calls.push(["type", char]); } },
    releaseAll: record("releaseAll"), close: record("close"),
    isPasswordFocused: async () => driver.isPassword,
    windows: async () => [{ id: 7, title: "Open a file", app: "zenity", x: 300, y: 600, width: 900, height: 300, isActive: true }],
    focusWindow: async (id) => { driver.calls.push(["focusWindow", id]); return true; },
  });
}

async function start(t, { dataDir = null, entry = { name: "Own", screenControl: true } } = {}) {
  const dir = dataDir || await fs.mkdtemp(path.join(os.tmpdir(), "screen-pause-"));
  const store = new SessionStore(path.join(dir, "sessions.json"));
  await store.load();
  if (!dataDir) await store.set(AGENT, entry);
  const master = { on: true };
  const resumed = [];
  const drivers = [];
  const manager = new ScreenControl({
    dataDir: dir, presenceCheckMs: 0, getMode: () => "autonomous", isMasterOn: () => master.on, pauses: storePauses(store),
    canRequest: (id) => store.get(id)?.screenControl !== false,
    isEnabled: (id) => Boolean(screenPermission(store.get(id), null, "owner")),
    pick: () => ({ driver: drivers[drivers.push(fakeDriver()) - 1], reason: null }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.agentSessionId = request.headers["x-agent"] || undefined;
    request.apiTokenId = request.headers["x-token"] || undefined;
    request.profile = { id: "owner" };
    next();
  });
  app.use(screenControlRoutes({
    screenControl: manager, store, projects: { get: () => null }, primaryProfileId: "owner", sessionVisible: () => true,
    setEnabled: (id, isEnabled) => store.set(id, { ...store.get(id), screenControl: isEnabled }), setProjectEnabled: async () => {},
    setMaster: async (isEnabled) => { master.on = isEnabled; }, tellResumed: async (id) => resumed.push(id),
  }));
  app.use((error, _request, response, _next) => { response.status(error.statusCode || 500).json({ error: error.message }); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => { server.close(); await manager.closeAll(); clearInterval(manager.sweeper); });
  const call = async (method, url, { agent = false, token = false, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method, headers: { "content-type": "application/json", ...(agent ? { "x-agent": AGENT } : {}), ...(token ? { "x-token": "key" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : null };
  };
  const agent = (method, suffix, body) => call(method, screenOf(suffix), { agent: true, body });
  const act = () => agent("POST", "/action", PRESS);
  return { dir, store, manager, master, resumed, drivers, call, agent, act, stop: () => call("POST", screenOf("/stop")) };
}

test("Stop pauses the agent and leaves its setting; every screen way is refused and no card is offered", async (t) => {
  const { store, agent, act, stop, manager, call } = await start(t);
  assert.equal((await act()).status, 200);
  assert.equal((await stop()).body.paused, true);
  assert.equal(store.get(AGENT).screenControl, true);
  assert.equal(manager.get(AGENT), null);
  for (const [method, suffix, body] of [["POST", "/action", PRESS], ["GET", "/screenshot"], ["POST", "/ask", { reason: "x" }], ["POST", "/confirm", { kind: "pay", summary: "x" }], ["POST", "/enable-request"], ["GET", "/hand-back"]]) {
    const reply = await agent(method, suffix, body);
    assert.equal(reply.status, 403, suffix);
    assert.match(reply.body.error, /^The person stopped you: .*Do not retry and do not look for another way/, suffix);
  }
  assert.deepEqual((await call("GET", "/api/screen-control")).body.computer.off, [{ sessionId: AGENT, name: "Own", paused: true, notice: true }]);
  const tabs = new ComputerBrowser({ screenControl: manager });
  assert.equal(tabs.usable(AGENT), false);
  await assert.rejects(tabs.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://example.com/" } }), /stopped you/);
  await assert.rejects(tabs.route({ sessionId: AGENT, profileId: "owner", body: { browser: "chrome" } }), /stopped you/);
  assert.equal(await tabs.route({ sessionId: AGENT, profileId: "owner", body: { browser: "isolated" } }), null);
  assert.equal(manager.pendingRequests().length, 0);
});

test("only the person lifts the pause: not an agent, not an API key, not time, not another switch", async (t) => {
  const { call, agent, act, stop, manager, resumed, master } = await start(t);
  await stop();
  assert.equal((await agent("POST", "/resume")).status, 403);
  assert.equal((await agent("PUT", "/enabled", { enabled: true })).status, 403);
  assert.equal((await call("POST", screenOf("/resume"), { token: true })).status, 403);
  await call("PUT", "/api/screen-control/all-agents", { body: { enabled: true } });
  await call("PUT", "/api/screen-control/enabled", { body: { enabled: true } });
  master.on = true;
  manager.now = () => Date.now() + 30 * 86_400_000;
  manager.sweep();
  assert.equal((await act()).status, 403);
  assert.equal(manager.isPaused(AGENT), true);
  assert.equal((await call("POST", screenOf("/resume"))).body.paused, false);
  assert.equal((await act()).status, 200);
  assert.deepEqual(resumed, [AGENT]);
});

test("the pause is still there after a restart", async (t) => {
  const first = await start(t);
  await first.stop();
  const again = await start(t, { dataDir: first.dir });
  assert.equal((await again.act()).status, 403);
  assert.equal(again.store.get(AGENT).screenControl, true);
});

test("turning the setting off still wins: no pause, no card, its own words", async (t) => {
  const { call, agent, act, stop, manager, store } = await start(t);
  await stop();
  await call("PUT", screenOf("/enabled"), { body: { enabled: false } });
  assert.equal(manager.isPaused(AGENT), false);
  assert.equal(store.get(AGENT).screenControl, false);
  manager.personWrote(AGENT);
  assert.match((await act()).body.error, /turned it off.*edit window.*\/\?view=settings&section=agents/);
  assert.equal((await agent("POST", "/enable-request")).status, 403);
  assert.deepEqual(screenOffAgents({ [AGENT]: store.get(AGENT) }, "owner"), [{ sessionId: AGENT, name: "Own", paused: false }]);
});
