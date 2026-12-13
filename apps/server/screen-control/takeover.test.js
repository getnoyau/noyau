// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { agentRouteAllowed } from "../agent-route-policy.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";
import { ScreenSession } from "./session.js";

const OWN = "noyau-agent-own";
const OTHER = "noyau-agent-other";
const FOREIGN = "noyau-agent-foreign";

// A screen without a display: it records the input it receives and lets a test move the "real" mouse.
function fakeDriver() {
  const driver = { calls: [], isScreenLocked: false, touch: null };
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
  });
}

async function openSession() {
  const driver = fakeDriver();
  return { driver, session: await new ScreenSession({ sessionId: OWN, driver }).start() };
}

const inputs = (driver) => driver.calls.filter(([name]) => name !== "releaseAll");

test("a click on the reduced image presses the real pixel, and every action is logged", async () => {
  const { driver, session } = await openSession();
  await session.act("agent", { type: "click", x: 640, y: 360, count: 2 });
  assert.deepEqual(inputs(driver), [["move", { x: 1921, y: 1081 }], ["button", "left", true], ["button", "left", false], ["button", "left", true], ["button", "left", false]]);
  await session.act("agent", { type: "scroll", deltaY: -200 });
  assert.deepEqual(inputs(driver).slice(-2), [["wheel", "up"], ["wheel", "up"]]);
  assert.deepEqual(session.steps.map(({ actor, action }) => [actor, action]), [["agent", "click"], ["agent", "scroll"]]);
  await assert.rejects(session.act("agent", { type: "click", x: 5000, y: 1 }), /outside the screen/);
  await assert.rejects(session.act("agent", { type: "format-disk" }), /Unknown screen action/);
  await session.close();
});

test("Take back stops a running action at once and refuses the agent until it is given back", async () => {
  const { driver, session } = await openSession();
  const startedAtMs = Date.now();
  const running = session.act("agent", { type: "wait", ms: 10_000 });
  setTimeout(() => session.setController("user"), 50);
  await assert.rejects(running, /taken over/);
  assert.ok(Date.now() - startedAtMs < 2000);
  assert.ok(driver.calls.some(([name]) => name === "releaseAll"));
  await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), { statusCode: 409 });
  await assert.rejects(session.screenshot(), /taken over/);

  // The user acts in real screen pixels, and what they type is never kept.
  await session.act("user", { type: "click", x: 3000, y: 2000 });
  assert.deepEqual(inputs(driver).find(([name]) => name === "move"), ["move", { x: 3000, y: 2000 }]);
  await session.act("user", { type: "type", text: "hunter2" });
  assert.doesNotMatch(JSON.stringify(session.steps), /hunter2/);

  session.setController("agent");
  await assert.rejects(session.act("user", { type: "press", key: "a" }), /Take the screen back/);
  assert.deepEqual(session.steps.filter((step) => /back/.test(step.action)).map(({ actor, action }) => [actor, action]), [["user", "take-back"], ["user", "give-back"]]);
  await session.close();
});

test("the real mouse or keyboard takes the screen back; a shaken desk does not", async () => {
  const { driver, session } = await openSession();
  driver.touch("motion");
  driver.touch("motion");
  assert.equal(session.controller, "agent");
  driver.touch("key");
  assert.deepEqual([session.controller, session.takenBy], ["user", "input"]);
  session.setController("agent");
  // The hand that clicked "Give back" is still on the mouse.
  driver.touch("button");
  assert.equal(session.controller, "agent");
  session.graceUntilMs = 0;
  for (let count = 0; count < 6; count += 1) driver.touch("motion");
  assert.equal(session.controller, "user");
  await session.close();
});

test("nothing is typed or captured on the lock screen", async () => {
  const { driver, session } = await openSession();
  driver.isScreenLocked = true;
  await assert.rejects(session.act("agent", { type: "type", text: "x" }), /locked/);
  await assert.rejects(session.screenshot(), /locked/);
  assert.deepEqual(inputs(driver), []);
  await session.close();
});

test("an ask hands the screen over and ends when the user gives it back", async () => {
  const { session } = await openSession();
  const ask = session.requestUser("Type the code you received");
  assert.deepEqual([session.controller, session.takenBy, ask.screen], ["user", "ask", true]);
  const outcome = session.waitForAsk(ask.id, 1000);
  session.setController("agent", { note: "done" });
  assert.deepEqual((({ status, note }) => ({ status, note }))(await outcome), { status: "done", note: "done" });
  await session.close();
});

async function serve(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-control-"));
  const entries = { [OWN]: { name: "Own", screenControl: true }, [OTHER]: { name: "Other" }, [FOREIGN]: { name: "Foreign", profileId: "guest", screenControl: true } };
  const drivers = [];
  const told = [];
  const availability = { reason: null };
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, isEnabled: (id) => entries[id]?.screenControl === true,
    pick: () => (availability.reason ? { driver: null, reason: availability.reason } : { driver: drivers[drivers.push(fakeDriver()) - 1], reason: null }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.agentSessionId = request.headers["x-agent"] || undefined;
    request.profile = { id: request.headers["x-profile"] || "owner" };
    next();
  });
  app.use(screenControlRoutes({
    screenControl: manager, store: { get: (id) => entries[id] || null }, primaryProfileId: "owner", sessionVisible: () => true,
    setEnabled: async (id, isEnabled) => { entries[id].screenControl = isEnabled; }, tellAgent: (id) => told.push(id),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    await manager.closeAll();
    await Promise.all([...manager.logs.values()].map((log) => log.queue));
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const call = async (method, url, { agent, profile, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...(agent ? { "x-agent": agent } : {}), ...(profile ? { "x-profile": profile } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const isJson = /json/.test(response.headers.get("content-type") || "");
    return { status: response.status, body: isJson ? await response.json() : await response.arrayBuffer() };
  };
  return { call, manager, drivers, told, availability, dataDir };
}

const screenOf = (id, rest = "") => `/api/sessions/${id}/screen${rest}`;
const PRESS = { type: "press", key: "Enter" };

test("the screen is off by default and only the computer owner turns it on, for their own agents", async (t) => {
  const { call, drivers, availability } = await serve(t);
  const refused = await call("POST", screenOf(OTHER, "/action"), { agent: OTHER, body: PRESS });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /off for this agent/);
  assert.equal((await call("GET", screenOf(OTHER, "/screenshot"), { agent: OTHER })).status, 403);
  assert.equal(drivers.length, 0);

  for (const who of [{ agent: OTHER }, { profile: "guest" }]) assert.equal((await call("PUT", screenOf(OTHER, "/enabled"), { ...who, body: { enabled: true } })).status, 403);
  assert.equal((await call("POST", screenOf(FOREIGN, "/action"), { agent: FOREIGN, body: PRESS })).status, 403);
  assert.equal((await call("POST", screenOf(OWN, "/action"), { agent: OTHER, body: PRESS })).status, 403);

  assert.equal((await call("PUT", screenOf(OTHER, "/enabled"), { body: { enabled: true } })).body.enabled, true);
  assert.equal((await call("POST", screenOf(OTHER, "/action"), { agent: OTHER, body: PRESS })).status, 200);
  // Turning it off ends the control at once.
  assert.equal((await call("PUT", screenOf(OTHER, "/enabled"), { body: { enabled: false } })).body.open, false);
  assert.ok(drivers.some((driver) => driver.calls.some(([name]) => name === "close")));

  availability.reason = "wayland";
  const unavailable = await call("PUT", screenOf(OTHER, "/enabled"), { body: { enabled: true } });
  assert.equal(unavailable.status, 409);
  assert.match(unavailable.body.error, /not available yet under Wayland/);
});

test("the banner names the agent, Take back pauses it, and one agent at a time holds the screen", async (t) => {
  const { call, told, manager } = await serve(t);
  assert.equal((await call("GET", "/api/screen-control")).body.active, null);
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  const { active } = (await call("GET", "/api/screen-control")).body;
  assert.deepEqual([active.sessionId, active.name, active.controller, active.step.action], [OWN, "Own", "agent", "press"]);
  assert.equal((await call("GET", "/api/screen-control", { profile: "guest" })).body.active, null);

  await call("PUT", screenOf(OTHER, "/enabled"), { body: { enabled: true } });
  assert.match((await call("POST", screenOf(OTHER, "/action"), { agent: OTHER, body: PRESS })).body.error, /Another agent has the screen/);

  assert.equal((await call("POST", screenOf(OWN, "/control"), { agent: OWN, body: { controller: "agent" } })).status, 403);
  assert.equal((await call("POST", screenOf(OWN, "/control"), { body: { controller: "user" } })).body.controller, "user");
  assert.equal((await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS })).status, 409);
  // Saying "done" is not a way around a screen taken back.
  assert.equal((await call("DELETE", screenOf(OWN), { agent: OWN })).body.closed, false);
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "agent" } });
  assert.deepEqual(told, [OWN]);
  assert.equal((await call("DELETE", screenOf(OWN), { agent: OWN })).body.closed, true);

  await manager.logs.get(OWN).queue;
  const { history } = (await call("GET", screenOf(OWN))).body;
  assert.deepEqual(history.map((step) => step.action).sort(), ["give-back", "press", "take-back"]);
});

test("agents reach the screen commands, never the switch or the hand-over", () => {
  for (const [method, rest] of [["GET", ""], ["DELETE", ""], ["POST", "/action"], ["GET", "/screenshot"], ["POST", "/ask"]]) assert.equal(agentRouteAllowed(method, screenOf(OWN, rest)), true, `${method} ${rest}`);
  for (const [method, rest] of [["PUT", "/enabled"], ["POST", "/control"], ["GET", "/stream"], ["GET", "/frame"]]) assert.equal(agentRouteAllowed(method, screenOf(OWN, rest)), false, `${method} ${rest}`);
  assert.equal(agentRouteAllowed("GET", "/api/screen-control"), false);
});
