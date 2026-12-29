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
import { AgentStop } from "../sessions/agent-stop.js";
import { NEEDS_ENABLE, ScreenControl } from "./manager.js";
import { pauseStoppedBefore, screenOffAgents, storePauses } from "./pause.js";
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

test("after the person writes, the agent may ask once: the card gives the screen back in one tap", async (t) => {
  const { agent, call, stop, act, manager, resumed, store } = await start(t);
  await stop();
  const stopping = new AgentStop({ store, tmux: {} });
  stopping.onPersonWrote = (id) => manager.personWrote(id);
  stopping.release(AGENT);
  // The message alone lifts nothing; the next command is told to ask.
  assert.equal(manager.isPaused(AGENT), true);
  assert.equal((await act()).body.error, NEEDS_ENABLE);
  const request = await agent("POST", "/enable-request");
  assert.equal(request.body.status, "pending");
  assert.equal((await call("GET", "/api/screen-control")).body.computer.requests[0].paused, true);
  const waiting = agent("GET", `/enable-request/${request.body.id}?waitMs=5000`);
  await call("POST", screenOf("/resume"));
  assert.equal((await waiting).body.status, "enabled");
  assert.equal((await act()).status, 200);
  assert.deepEqual(resumed, [], "an agent waiting on its card needs no message");
});

test("a refused card is never offered again, and an ignored one only after a new message", async (t) => {
  const { agent, call, stop, manager } = await start(t);
  await stop();
  manager.personWrote(AGENT);
  const first = await agent("POST", "/enable-request");
  await agent("DELETE", `/enable-request/${first.body.id}`);
  assert.match((await agent("POST", "/enable-request")).body.error, /stopped you/);
  manager.personWrote(AGENT);
  await agent("POST", "/enable-request");
  await call("POST", `/api/screen-control/requests/${AGENT}/deny`);
  manager.personWrote(AGENT);
  assert.match((await agent("POST", "/enable-request")).body.error, /stopped you/);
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

test("an agent an older Stop turned off stays off and gets the same card; one switched off by hand does not", async (t) => {
  const { store, manager, call, act } = await start(t, { entry: { name: "Own", screenControl: false } });
  await store.set("switched-off", { screenControl: false });
  await store.set("stopped-then-off", { screenControl: false });
  const marked = await pauseStoppedBefore({
    entries: store.all(), pauses: manager.pauses,
    history: async (id) => (id === AGENT ? [{ atMs: 5, actor: "user", action: "stop" }] : id === "stopped-then-off" ? [{ atMs: 5, actor: "user", action: "stop" }] : []),
    settingChanges: async () => [{ sessionId: "switched-off", action: "screen-control.disable", atMs: 4 }, { sessionId: "stopped-then-off", action: "screen-control.disable", atMs: 9 }],
  });
  assert.deepEqual(marked, [AGENT]);
  assert.equal(store.get(AGENT).screenControl, false);
  manager.personWrote(AGENT);
  assert.equal((await act()).body.error, NEEDS_ENABLE);
  await call("POST", screenOf("/resume"));
  assert.equal(store.get(AGENT).screenControl, true);
  assert.equal((await act()).status, 200);
});

const noticeOf = async (call) => (await call("GET", "/api/screen-control")).body.computer.off.find((item) => item.sessionId === AGENT)?.notice === true;

test("a Stop says so in the conversation until the person writes, and a new Stop says so again", async (t) => {
  const { call, stop, manager, store, agent } = await start(t);
  await stop();
  assert.equal(await noticeOf(call), true);
  manager.personWrote(AGENT);
  await store.queue;
  assert.equal(await noticeOf(call), false);
  assert.equal(manager.isPaused(AGENT), true);
  assert.equal((await agent("POST", "/enable-request")).body.status, "pending");
  await stop();
  assert.equal(await noticeOf(call), true);
});

test("closed by the person, the card stays gone after a restart and the agent stays paused; an agent cannot close it", async (t) => {
  const first = await start(t);
  await first.stop();
  assert.equal((await first.agent("POST", "/hide-notice")).status, 403);
  assert.equal((await first.call("POST", screenOf("/hide-notice"), { token: true })).status, 403);
  assert.equal(await noticeOf(first.call), true);
  assert.equal((await first.call("POST", screenOf("/hide-notice"))).body.paused, true);
  const again = await start(t, { dataDir: first.dir });
  assert.equal(await noticeOf(again.call), false);
  assert.equal((await again.act()).status, 403);
});

test("no card for a pause the start-up migration or a parent's Stop put there", async (t) => {
  const { store, manager, call, stop } = await start(t, { entry: { name: "Own", screenControl: false } });
  await pauseStoppedBefore({ entries: store.all(), pauses: manager.pauses, history: async () => [{ atMs: 5, actor: "user", action: "stop" }], settingChanges: async () => [] });
  assert.equal(manager.isPaused(AGENT), true);
  assert.equal(await noticeOf(call), false);
  await store.set("child", { name: "Child", creatorId: AGENT });
  await call("POST", screenOf("/resume"));
  await stop();
  assert.equal(manager.isPaused("child"), true);
  assert.equal(manager.pauses.get("child").notice, undefined);
  assert.equal(await noticeOf(call), true);
});

// A host that latches the stop (Windows) stays stopped as long as it runs: the screen given back is a new driver.
test("after the stop chord and Let it continue, the screen is reached through a new driver, the stopped one closed", async (t) => {
  const { act, call, drivers, manager } = await start(t);
  await act();
  drivers[0].touch("stop");
  const isClosed = () => drivers[0].calls.some(([name]) => name === "close");
  for (let turn = 0; turn < 200 && !isClosed(); turn += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(manager.isPaused(AGENT), true);
  assert.ok(isClosed());
  await call("POST", screenOf("/resume"));
  assert.equal((await act()).status, 200);
  const pressed = drivers.filter((driver) => driver.calls.some(([name]) => name === "press"));
  assert.deepEqual(pressed.map((driver) => driver === drivers[0]), [true, false], "the stopped driver is not used again");
});
