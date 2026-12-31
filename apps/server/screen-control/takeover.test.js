// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { agentRouteAllowed } from "../agent-route-policy.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { Confirmations } from "./confirm.js";
import { ScreenControl } from "./manager.js";
import { screenPermission } from "./permission.js";
import { ScreenSession } from "./session.js";

const OWN = "noyau-agent-own";
const OTHER = "noyau-agent-other";
const FOREIGN = "noyau-agent-foreign";
const INHERITS = "noyau-agent-inherits";

// A screen without a display: it records the input it receives and lets a test move the "real" mouse.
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

async function openSession() {
  const driver = fakeDriver();
  return { driver, session: await new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" }).start() };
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

test("a long scroll turns the wheel step by step, so a busy page misses none, and stops halfway when the screen is taken back", async () => {
  const { driver, session } = await openSession();
  const turns = [];
  driver.wheel = async () => { turns.push(performance.now()); };
  await session.act("agent", { type: "scroll", deltaY: 500 });
  assert.equal(turns.length, 5);
  assert.ok(turns.slice(1).every((at, index) => at - turns[index] >= 15), `turns sent together: ${turns}`);

  turns.length = 0;
  driver.wheel = async () => { if (turns.push(0) === 3) session.setController("user"); };
  await assert.rejects(session.act("agent", { type: "scroll", deltaY: 3000 }), /taken over/);
  assert.equal(turns.length, 3);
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

test("the lock is asked for every action, and a picture taken while the screen locks is not given", async () => {
  const { driver, session } = await openSession();
  await session.screenshot();
  driver.isScreenLocked = true;
  await assert.rejects(session.screenshot(), /locked/, "right after a picture");
  driver.isScreenLocked = false;
  await session.act("agent", { type: "press", key: "Enter" });
  driver.isScreenLocked = true;
  await assert.rejects(session.act("agent", { type: "press", key: "Enter" }), /locked/, "right after an action");
  driver.isScreenLocked = false;
  const { capture } = driver;
  driver.capture = async (...args) => { driver.isScreenLocked = true; return capture(...args); };
  await assert.rejects(session.screenshot(), /locked/, "locked during the capture");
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

test("the agent never types in a password field, even reached halfway through a text", async () => {
  const { driver, session } = await openSession();
  driver.isPassword = true;
  for (const action of [{ type: "type", text: "hunter2" }, { type: "press", key: "a" }, { type: "press", key: "Control+v" }]) await assert.rejects(session.act("agent", action), { statusCode: 403, message: /password field/ });
  assert.deepEqual(inputs(driver), []);
  assert.doesNotMatch(JSON.stringify(session.steps), /hunter2/);
  assert.equal(session.steps.at(-1).action, "password-refused");
  await session.act("agent", { type: "press", key: "Tab" });

  driver.isPassword = false;
  const typeKey = driver.type;
  driver.type = async (text, check) => { await typeKey(text, check); if (text.includes("\t")) driver.isPassword = true; };
  await assert.rejects(session.act("agent", { type: "type", text: "zoe\thunter2" }), /password field/);
  assert.equal(driver.calls.filter(([name]) => name === "type").map(([, char]) => char).join(""), "zoe\t");
  // The user types their own password.
  session.setController("user");
  await session.act("user", { type: "type", text: "x" });
  await session.close();
});

test("windows come in the agent's coordinates and each action is logged with the screenshot it was based on", async () => {
  const { driver, session } = await openSession();
  const { windows } = await session.act("agent", { type: "windows" });
  assert.deepEqual(windows, [{ id: 7, title: "Open a file", app: "zenity", x: 100, y: 200, width: 300, height: 100, isActive: true }]);
  await session.act("agent", { type: "focus", id: 7 });
  assert.deepEqual(inputs(driver).at(-1), ["focusWindow", 7]);
  await assert.rejects(session.act("agent", { type: "focus", id: 8 }), { statusCode: 404 });
  const image = await session.screenshot();
  await session.act("agent", { type: "click", x: 1, y: 1 });
  const shot = crypto.createHash("sha256").update(image.data).digest("hex");
  assert.deepEqual(session.steps.slice(-2).map((step) => [step.action, step.shot]), [["screenshot", shot], ["click", shot]]);
  await session.close();
});

async function serve(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-control-"));
  const entries = { [OWN]: { name: "Own", screenControl: true }, [OTHER]: { name: "Other" }, [FOREIGN]: { name: "Foreign", profileId: "guest", screenControl: true } };
  const projects = { shop: { name: "Shop" }, guests: { name: "Guests", profileId: "guest" } };
  entries[INHERITS] = { name: "Inherits", projectId: "shop" };
  const chrome = { holder: null };
  const drivers = [];
  const told = [];
  const availability = { reason: null };
  const master = { on: true };
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, getMode: () => "autonomous", isMasterOn: () => master.on, canRequest: (id) => entries[id]?.screenControl !== false, isEnabled: (id) => Boolean(screenPermission(entries[id], projects[entries[id]?.projectId], "owner")),
    chromeHolder: () => chrome.holder,
    openPage: async (_id, url) => new URL(url).origin,
    pick: () => (availability.reason ? { driver: null, reason: availability.reason } : { driver: drivers[drivers.push(fakeDriver()) - 1], reason: null }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.agentSessionId = request.headers["x-agent"] || undefined;
    request.profile = { id: request.headers["x-profile"] || "owner" };
    next();
  });
  const creating = new Set();
  app.use(screenControlRoutes({
    isCreatingKey: (id) => creating.has(id), screenControl: manager, store: { get: (id) => entries[id] || null }, projects: { get: (id) => projects[id] }, setProjectEnabled: async (id, isEnabled) => { projects[id].screenControl = isEnabled; }, primaryProfileId: "owner", sessionVisible: () => true,
    setEnabled: async (id, isEnabled) => { entries[id].screenControl = isEnabled; }, tellAgent: (id) => told.push(id),
    setMaster: async (isEnabled) => { master.on = isEnabled; }, notifyEnable: (id) => told.push(`enable:${id}`),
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
  const call = async (method, url, { agent, profile, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...(agent ? { "x-agent": agent } : {}), ...(profile ? { "x-profile": profile } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const isJson = /json/.test(response.headers.get("content-type") || "");
    return { status: response.status, body: isJson ? await response.json() : await response.arrayBuffer() };
  };
  return { call, manager, drivers, told, availability, dataDir, entries, chrome, master, creating };
}

const screenOf = (id, rest = "") => `/api/sessions/${id}/screen${rest}`;
const PRESS = { type: "press", key: "Enter" };

test("the screen is off by default and only the computer owner turns it on, for their own agents", async (t) => {
  const { call, drivers, availability } = await serve(t);
  const refused = await call("POST", screenOf(OTHER, "/action"), { agent: OTHER, body: PRESS });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /Screen control is off/);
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
  assert.match((await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: { type: "click", label: "File" } })).body.error, /No control shows "File"/);
});

test("agents reach the screen commands, never the switch or the hand-over", () => {
  for (const [method, rest] of [["GET", ""], ["DELETE", ""], ["POST", "/action"], ["GET", "/screenshot"], ["POST", "/ask"]]) assert.equal(agentRouteAllowed(method, screenOf(OWN, rest)), true, `${method} ${rest}`);
  for (const [method, rest] of [["PUT", "/enabled"], ["POST", "/control"], ["POST", "/stop"], ["GET", "/stream"], ["GET", "/frame"]]) assert.equal(agentRouteAllowed(method, screenOf(OWN, rest)), false, `${method} ${rest}`);
  assert.equal(agentRouteAllowed("GET", "/api/screen-control"), false);
  assert.equal(agentRouteAllowed("PUT", "/api/projects/shop/screen/enabled"), false);
});

test("Stop ends a running action within a second and the agent cannot start again", async (t) => {
  const { call, drivers, entries } = await serve(t);
  const running = call("POST", screenOf(OWN, "/action"), { agent: OWN, body: { type: "wait", ms: 10_000 } });
  while (!drivers[0]?.touch || (await call("GET", screenOf(OWN))).body.open !== true) await new Promise((resolve) => { setTimeout(resolve, 10); });
  const startedAtMs = Date.now();
  assert.equal((await call("POST", screenOf(OWN, "/stop"), { agent: OWN })).status, 403);
  const stopped = await call("POST", screenOf(OWN, "/stop"));
  // Paused, the setting left as it was.
  assert.deepEqual([stopped.body.open, stopped.body.enabled, stopped.body.paused], [false, true, true]);
  const cut = await running;
  assert.equal(cut.status, 403);
  assert.match(cut.body.error, /stopped you/);
  assert.ok(Date.now() - startedAtMs < 1000);
  assert.equal((await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS })).status, 403);
  assert.equal(entries[OWN].screenControl, true);
  assert.ok((await call("GET", screenOf(OWN))).body.history.some((step) => step.action === "stop" && step.actor === "user"));
});

test("the stop shortcut on the real keyboard stops too, even after the keys took the screen back", async (t) => {
  const { call, drivers, manager } = await serve(t);
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  drivers[0].touch("key");
  drivers[0].touch("stop");
  for (let turn = 0; turn < 50 && manager.get(OWN); turn += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(manager.get(OWN), null);
  assert.equal((await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS })).status, 403);
});

test("a project turns it on for its agents, an agent's own setting wins, and turning it off ends it", async (t) => {
  const { call, entries, manager } = await serve(t);
  const path = "/api/projects/shop/screen";
  assert.equal((await call("GET", path)).body.enabled, false);
  for (const who of [{ agent: INHERITS }, { profile: "guest" }]) assert.equal((await call("PUT", `${path}/enabled`, { ...who, body: { enabled: true } })).status, 403);
  assert.equal((await call("PUT", "/api/projects/guests/screen/enabled", { body: { enabled: true } })).status, 404);
  assert.equal((await call("PUT", `${path}/enabled`, { body: { enabled: true } })).body.enabled, true);
  assert.equal((await call("POST", screenOf(INHERITS, "/action"), { agent: INHERITS, body: PRESS })).status, 200);
  await call("PUT", `${path}/enabled`, { body: { enabled: false } });
  assert.equal(manager.get(INHERITS), null);

  await call("PUT", `${path}/enabled`, { body: { enabled: true } });
  entries[INHERITS].screenControl = false;
  assert.equal((await call("POST", screenOf(INHERITS, "/action"), { agent: INHERITS, body: PRESS })).status, 403);
  assert.equal(screenPermission({ profileId: "guest", projectId: "shop" }, { screenControl: true }, "owner"), null);
  assert.equal(screenPermission({}, { profileId: "guest", screenControl: true }, "owner"), null);
});

test("an agent waits while another one drives Chrome on the same screen", async (t) => {
  const { call, chrome } = await serve(t);
  chrome.holder = OTHER;
  assert.match((await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS })).body.error, /using Chrome/);
  chrome.holder = OWN;
  const opened = await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: { type: "open", url: "https://example.com/a?b=1" } });
  assert.equal(opened.body.step.site, "https://example.com");
});

test("computer control is off by default: an agent's request raises a card, and Enable allows the option and that agent", async (t) => {
  const { call, master, entries, drivers, told } = await serve(t);
  master.on = false;
  const refused = await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /^Screen control is off\. The founder must turn it on/);
  assert.equal(drivers.length, 0);

  // Only an agent asks; the card is the owner's.
  entries[OTHER].screenControl = undefined;
  const request = await call("POST", screenOf(OTHER, "/enable-request"), { agent: OTHER });
  assert.equal(request.body.status, "pending");
  assert.deepEqual(told, [`enable:${OTHER}`]);
  assert.equal((await call("POST", screenOf(OTHER, "/enable-request"), { agent: OTHER })).body.id, request.body.id);
  assert.equal(told.length, 1);
  const overview = await call("GET", "/api/screen-control");
  assert.deepEqual(overview.body.computer.requests.map((item) => item.sessionId), [OTHER]);
  assert.equal(overview.body.computer.enabled, false);
  assert.equal((await call("PUT", "/api/screen-control/enabled", { agent: OTHER, body: { enabled: true } })).status, 403);
  assert.equal((await call("PUT", "/api/screen-control/enabled", { profile: "guest", body: { enabled: true } })).status, 403);

  const waiting = call("GET", screenOf(OTHER, `/enable-request/${request.body.id}?waitMs=5000`), { agent: OTHER });
  assert.equal((await call("PUT", "/api/screen-control/enabled", { body: { enabled: true } })).body.enabled, true);
  assert.equal((await waiting).body.status, "enabled");
  assert.equal(entries[OTHER].screenControl, true);
  assert.equal((await call("POST", screenOf(OTHER, "/action"), { agent: OTHER, body: PRESS })).status, 200);

  // Switching the option off ends every session at once.
  await call("PUT", "/api/screen-control/enabled", { body: { enabled: false } });
  assert.equal((await call("POST", screenOf(OTHER, "/action"), { agent: OTHER, body: PRESS })).status, 403);
});

test("a declined request answers the agent, and an agent turned off cannot ask again", async (t) => {
  const { call, master, entries } = await serve(t);
  master.on = false;
  entries[OTHER].screenControl = undefined;
  const request = await call("POST", screenOf(OTHER, "/enable-request"), { agent: OTHER });
  await call("POST", `/api/screen-control/requests/${OTHER}/deny`);
  assert.equal((await call("GET", screenOf(OTHER, `/enable-request/${request.body.id}?waitMs=2000`), { agent: OTHER })).body.status, "denied");
  entries[OTHER].screenControl = false;
  const stopped = await call("POST", screenOf(OTHER, "/enable-request"), { agent: OTHER });
  assert.equal(stopped.status, 403);
  assert.match(stopped.body.error, /turned it off/);
});

test("without a graphical session the option is not offered and a request says why in one line", async (t) => {
  const { call, availability, master, entries } = await serve(t);
  master.on = false;
  availability.reason = "no-display";
  entries[OTHER].screenControl = undefined;
  const request = await call("POST", screenOf(OTHER, "/enable-request"), { agent: OTHER });
  assert.equal(request.status, 503);
  assert.equal(request.body.error, "This computer has no screen session Noyau can control.");
  const overview = await call("GET", "/api/screen-control");
  assert.deepEqual([overview.body.computer.available, overview.body.computer.reason], [false, "no-display"]);
  assert.equal((await call("PUT", "/api/screen-control/enabled", { body: { enabled: true } })).status, 409);
});

test("a desktop that asks for a password, or does not say so, gives the agent no picture and takes no key; the person still watches", async (t) => {
  let asked = async () => false;
  const { session, driver } = await openSession();
  t.after(() => session.close());
  driver.isPasswordAsked = () => asked();
  await session.screenshot();
  const before = driver.calls.length;
  for (const [answer, told] of [[async () => true, /itself asks for a password/], [async () => { throw new Error("no answer"); }, /did not say what is on the screen/]]) {
    asked = answer;
    for (const attempt of [() => session.screenshot(), () => session.act("agent", { type: "click", x: 10, y: 10 }), () => session.act("agent", { type: "press", key: "Enter" })]) await assert.rejects(attempt(), told);
    assert.ok((await session.frame(400)).data.length > 100);
  }
  assert.equal(driver.calls.length, before);
  // It came while the picture was taken.
  let round = 0;
  asked = async () => (round += 1) > 1;
  await assert.rejects(session.screenshot(), /itself asks for a password/);
});

test("windows and sites off limits for agents are refused and logged", async () => {
  const { deniedWindow, deniedSite, isPasswordPrompt } = await import("./deny.js");
  assert.equal(deniedWindow({ app: "gnome-terminal-server", title: "bash" }), "terminal");
  assert.equal(deniedWindow({ app: "Terminal", title: "zsh" }), "terminal", "Apple's own terminal");
  for (const app of ["org.gnome.Terminal", "org.gnome.Ptyxis", "ptyxis", "org.gnome.Console", "kgx", "xfce4-terminal", "foot", "org.wezfurlong.wezterm", "dev.warp.Warp-Stable", "WindowsTerminal"]) assert.equal(deniedWindow({ app, title: "~" }), "terminal", app);
  for (const app of ["org.gnome.TextEditor", "warpinator", "footnote", "terminal-velocity-game", "steam", "google-chrome"]) assert.equal(deniedWindow({ app, title: "~" }), null, app);
  assert.equal(deniedWindow({ app: "ターミナル", appId: "com.apple.Terminal", title: "zsh" }), "terminal", "a translated name does not hide the app's id");
  assert.equal(deniedWindow({ app: "Trousseaux d'accès", appId: "com.bitwarden.desktop", title: "x" }), "password manager");
  for (const [app, appId] of [["Mots de passe", "com.apple.Passwords"], ["Mots de passe", "com.apple.Passwords.MenuBarExtra"], ["Trousseaux d'accès", "com.apple.keychainaccess"]]) assert.equal(deniedWindow({ app, appId, title: app }), "password manager", appId);
  assert.equal(deniedWindow({ app: "Safari", appId: "com.apple.Safari", title: "Mots de passe" }), null, "a page about passwords");
  assert.equal(deniedWindow({ app: "Mots de passe", appId: "com.example.notes", title: "Trousseaux d'accès" }), null, "only Apple's ids");
  assert.equal(deniedWindow({ app: "ptyxis", title: "~" }, { ownTerminal: true }), null);
  assert.equal(deniedWindow({ app: "Bitwarden", title: "Vault" }), "password manager");
  assert.equal(deniedWindow({ app: "google-chrome", title: "Noyau" }), "Noyau");
  assert.equal(deniedWindow({ app: "google-chrome", title: "Noyau - Agents" }), null);
  assert.equal(deniedWindow({ app: "google-chrome", title: "Noyau - YouTube - Google Chrome" }), null);
  assert.equal(deniedWindow({ app: "google-chrome", title: "Noyau - Google Chrome" }), "Noyau");
  assert.equal(deniedWindow({ app: "google-chrome", title: "Noyau (@getnoyau) / X - Google Chrome" }), null);
  assert.equal(deniedWindow({ app: "google-chrome", title: "getnoyau (@getnoyau) \u2022 Instagram photos and videos - Google Chrome" }), null);
  assert.equal(deniedWindow({ app: "google-chrome", title: "Online banking - Barclays" }), "bank");
  assert.equal(deniedWindow({ app: "google-chrome", title: "Etsy - create a shop" }), null);
  assert.equal(deniedWindow({ app: "gnome-terminal-server", title: "bash" }, { ownTerminal: true }), null);
  assert.equal(deniedWindow({ app: "1password", title: "Vault" }, { ownTerminal: true }), "password manager");
  for (const app of ["Gcr-prompter", "kwalletd6", "org.kde.ksecretd"]) assert.equal(isPasswordPrompt({ app, title: "x" }), true, app);
  assert.equal(isPasswordPrompt({ app: "google-chrome", title: "gcr-prompter: Unlock Login Keyring" }), false, "a page cannot pass for it by its title");
  assert.equal(deniedSite("https://www.paypal.com/signin"), "www.paypal.com");
  assert.equal(deniedSite("https://mabanque.fr/"), "mabanque.fr");
  assert.equal(deniedSite("https://developers.facebook.com/apps"), null);

  const driver = fakeDriver();
  driver.windows = async () => [{ id: 1, title: "1Password", app: "1password", isActive: true }];
  const session = new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" });
  await session.start();
  await assert.rejects(session.act("agent", { type: "click", x: 5, y: 5 }), { statusCode: 403 });
  await assert.rejects(session.screenshot(), { statusCode: 403 });
  assert.equal(session.steps.filter((step) => step.action === "denied").length, 2);
  assert.ok(!inputs(driver).some(([name]) => name === "button"));
  driver.windows = async () => [{ id: 2, title: "Etsy", app: "google-chrome", isActive: true }];
  await session.act("agent", { type: "click", x: 5, y: 5 });
  await session.close();
});

test("the person's press-drag-release holds the button down between pointer actions; the agent cannot use it", async () => {
  const driver = fakeDriver();
  const session = await new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" }).start();
  session.setController("user");
  driver.calls.length = 0;
  await session.act("user", { type: "pointer", phase: "down", x: 10, y: 20 });
  await session.act("user", { type: "pointer", phase: "move", x: 40, y: 20 });
  await session.act("user", { type: "pointer", phase: "move", x: 90, y: 22 });
  assert.ok(!driver.calls.some(([name]) => name === "releaseAll"), "the button stays down while the drag goes on");
  const up = await session.act("user", { type: "pointer", phase: "up", x: 120, y: 22 });
  assert.equal(up.action, "drag");
  const names = driver.calls.map(([name, ...args]) => (name === "button" ? `button:${args.join(",")}` : name)).filter((name) => name === "move" || name.startsWith("button") || name === "releaseAll");
  assert.deepEqual(names.slice(0, 6), ["move", "button:left,true", "move", "move", "move", "button:left,false"]);
  assert.equal(names.at(-1), "releaseAll");
  await assert.rejects(session.act("user", { type: "pointer", phase: "dance", x: 1, y: 1 }), /Unknown pointer phase/);
  session.setController("agent");
  await assert.rejects(session.act("agent", { type: "pointer", phase: "down", x: 1, y: 1 }), { statusCode: 403 });
  await session.close();
});

test("a terminal the agent opened itself is usable; one that was already open or that a person opened stays refused", async () => {
  const driver = fakeDriver();
  const browser = { id: 1, title: "Files", app: "nautilus", isActive: true };
  const terminal = (id) => ({ id, title: "Terminal", app: "gnome-terminal-server", isActive: true });
  driver.windows = async () => [terminal(5), browser];
  const session = new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" });
  await session.start();
  await assert.rejects(session.act("agent", { type: "click", x: 5, y: 5 }), { statusCode: 403 });
  driver.windows = async () => [terminal(5), { ...browser, isActive: false }, { ...terminal(9), isActive: false }];
  await assert.rejects(session.screenshot(), { statusCode: 403 });
  driver.windows = async () => [{ ...terminal(5), isActive: false }, { ...browser, isActive: false }, terminal(9)];
  await session.act("agent", { type: "click", x: 5, y: 5 });
  driver.windows = async () => [{ ...terminal(5), isActive: false }, { ...browser, isActive: false }, { ...terminal(9), isActive: false }, { ...terminal(12), isActive: true }];
  session.setController("user");
  session.setController("agent");
  await session.act("agent", { type: "windows" });
  await assert.rejects(session.act("agent", { type: "click", x: 5, y: 5 }), { statusCode: 403 });
  await session.close();
});

test("Supervised (the default): no action before the plan is approved, then each one waits 3 s with a Stop; Autonomous skips both", async () => {
  const driver = fakeDriver();
  const session = await new ScreenSession({ sessionId: OWN, driver }).start();
  assert.equal(session.mode, "supervised");
  await assert.rejects(session.act("agent", { type: "click", x: 5, y: 5 }), /Supervised mode: show your plan first/);
  const plan = session.requestConfirm("plan", "1. Open File\n2. Click New");
  session.answerConfirm(plan.id, true);
  const stopped = session.act("agent", { type: "click", x: 5, y: 5 });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(session.state().pendingStop.label, "click");
  session.stopPending();
  await assert.rejects(stopped, /founder stopped this action/);
  assert.equal(session.planApproved, false, "a stop asks for a new plan");
  assert.equal(driver.calls.filter(([name]) => name === "button").length, 0, "the stopped click never reached the screen");
  session.setMode("autonomous");
  await session.act("agent", { type: "click", x: 5, y: 5 });
  assert.ok(driver.calls.some(([name]) => name === "button"));
  await session.close();
});

test("the banner's stream tells each announced action at once and takes no picture; the mode is kept per conversation", async (t) => {
  const { call, manager, drivers } = await serve(t);
  const modes = {};
  Object.assign(manager, { getMode: (id) => modes[id], saveMode: (id, mode) => { modes[id] = mode; } });
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: { type: "wait", seconds: 0 } });
  const session = manager.get(OWN);
  session.answerConfirm(session.requestConfirm("plan", "1. Press Enter").id, true);
  const told = [];
  const pictures = () => drivers[0].calls.filter(([name]) => name === "capture").length;
  const before = pictures();
  const leave = session.subscribe((event, payload) => told.push([event, payload.pendingStop?.label, payload.planApproved]), { hasFrames: false });
  const announcedAtMs = Date.now();
  const pressed = session.act("agent", PRESS);
  while (!told.some(([, label]) => label)) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.ok(Date.now() - announcedAtMs < 1000, "well inside the 3 s");
  assert.equal((await call("POST", screenOf(OWN, "/stop-action"))).status, 200);
  await assert.rejects(pressed, /founder stopped this action/);
  assert.deepEqual(told.at(-1), ["state", undefined, false], "the plan is no longer shown as approved");
  assert.match((await call("POST", screenOf(OWN, "/stop-action"))).body.error, /Too late/);
  assert.equal(session.frameTimer, null);
  assert.equal(told.some(([event]) => event === "frame"), false);
  assert.equal(pictures(), before);

  // Someone watching gets pictures; the banner beside them still gets none.
  const seen = [];
  const stopWatching = session.subscribe((event) => seen.push(event));
  while (!seen.includes("frame")) await new Promise((resolve) => { setTimeout(resolve, 10); });
  stopWatching();
  assert.equal(session.frameTimer, null, "pictures stop with the last person watching");
  assert.equal(told.some(([event]) => event === "frame"), false);
  leave();

  assert.equal((await call("GET", screenOf(OWN), { agent: OWN })).body.mode, "supervised");
  assert.equal((await call("PUT", screenOf(OWN, "/mode"), { agent: OWN, body: { mode: "autonomous" } })).status, 403, "never the agent");
  await call("PUT", screenOf(OWN, "/mode"), { body: { mode: "autonomous" } });
  await manager.close(OWN);
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  assert.equal(manager.active().mode, "autonomous");
  assert.equal(manager.modeOf(OTHER), "supervised", "another conversation keeps its own");
});

test("the agent's clicks leave a menu the time to accept the next one; a double click stays one", async () => {
  const { driver, session } = await openSession();
  const pressedAtMs = [];
  driver.button = async (_name, isDown) => { if (isDown) pressedAtMs.push(performance.now()); };
  // The screen changes at once, as when a menu opens: nothing else then holds the next click back.
  driver.capture = async (area) => { const widthPx = area?.width || 64; const heightPx = area?.height || 36; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4, pressedAtMs.length * 60) }; };
  const click = { type: "click", x: 5, y: 5 };
  await session.act("agent", click);
  await session.act("agent", { ...click, count: 2 });
  assert.equal(pressedAtMs.length, 3);
  assert.ok(pressedAtMs[1] - pressedAtMs[0] > 500, "GTK 3 ignores a click within 500 ms of the one that opened the menu");
  assert.ok(pressedAtMs[2] - pressedAtMs[1] < 300);
  // Someone who comes during the wait stops the click.
  const waiting = session.act("agent", click);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  session.setController("user");
  await assert.rejects(waiting, { statusCode: 409 });
  assert.equal(pressedAtMs.length, 3);
  await session.close();
});

test("the settings app is open to agents; only a sensitive panel needs the one-tap card", () => {
  const confirmations = new Confirmations();
  const act = { type: "click" };
  assert.equal(confirmations.needed(act, { app: "gnome-control-center", title: "Display" }), null);
  assert.equal(confirmations.needed(act, { app: "gnome-control-center", title: "Power" }), null);
  assert.equal(confirmations.needed(act, { app: "gnome-control-center", title: "Users" }), "system");
  assert.equal(confirmations.needed(act, { app: "gnome-control-center", title: "Privacy & Security" }), "system");
  assert.equal(confirmations.needed(act, { app: "google-chrome", title: "Security checklist - Google Chrome" }), null, "only the settings app");
});

test("the agent's short line travels beside the full summary, on one line, and is absent when not given", () => {
  const confirmations = new Confirmations();
  const full = confirmations.request("plan", "1. Open Files\n2. Sort by date", "  Sort\n the files ");
  assert.equal(full.short, "Sort the files");
  assert.equal(full.summary, "1. Open Files\n2. Sort by date");
  confirmations.cancel(full.id);
  assert.equal("short" in confirmations.request("plan", "1. Open Files"), false);
});

test("an irreversible action never carries the agent's short line: only its real text is kept", () => {
  for (const kind of ["pay", "delete", "publish", "sign-in", "system"]) {
    const confirmation = new Confirmations().request(kind, "Pay 900 EUR to Acme", "Nothing important");
    assert.equal("short" in confirmation, false, kind);
    assert.equal(confirmation.summary, "Pay 900 EUR to Acme", kind);
  }
});

test("the short line an agent sends reaches the founder's card", async (t) => {
  const { call } = await serve(t);
  const asked = await call("POST", screenOf(OWN, "/confirm"), { agent: OWN, body: { kind: "plan", summary: "1. Open Files\n2. Sort by date", short: "Sort the files" } });
  assert.equal(asked.status, 200);
  const { body } = await call("GET", "/api/screen-control");
  assert.equal(body.active.confirm.short, "Sort the files");
  assert.match(body.active.confirm.summary, /2\. Sort by date/);
});

test("closing every screen waits for the action log", async (t) => {
  const { manager, dataDir } = await serve(t);
  const session = await manager.acquire(OWN);
  manager.logOf(OWN).queue = new Promise((resolve) => { setTimeout(resolve, 100); });
  session.logStep("agent", "last-step");
  await manager.closeAll();
  assert.match(await fs.readFile(path.join(dataDir, "screen-control", `${OWN}.jsonl`), "utf8"), /last-step/);
});

test("idle screens still close after the option was turned off and on again", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { call, manager } = await serve(t);
  for (const enabled of [false, true]) assert.equal((await call("PUT", "/api/screen-control/enabled", { body: { enabled } })).status, 200);
  await manager.acquire(OWN);
  const later = Date.now() + 3 * 60_000;
  manager.now = () => later;
  t.mock.timers.tick(10_000);
  assert.equal(manager.get(OWN), null);
});

test("an idle screen closes after two minutes, but not while a confirmation card waits for the founder", async (t) => {
  const { manager } = await serve(t);
  const clock = { ms: Date.now() };
  manager.now = () => clock.ms;
  const passMinutes = (minutes) => { clock.ms += minutes * 60_000; manager.sweep(); };

  await manager.acquire(OWN);
  passMinutes(1.9);
  assert.ok(manager.get(OWN));
  passMinutes(0.2);
  assert.equal(manager.get(OWN), null, "nothing pending: closed after 2 minutes");

  for (const settle of [(session, id) => session.answerConfirm(id, true), (session, id) => session.confirmations.cancel(id)]) {
    const session = await manager.acquire(OWN);
    const { id } = session.requestConfirm("plan", "1. Open the page");
    passMinutes(10);
    passMinutes(10);
    assert.equal(manager.get(OWN), session, "the card is still there");
    assert.equal(manager.active().confirm.id, id);
    settle(session, id);
    passMinutes(1.9);
    assert.equal(manager.get(OWN), session, "the idle clock restarted when the card was settled");
    passMinutes(0.2);
    assert.equal(manager.get(OWN), null);
  }

  const session = await manager.acquire(OWN);
  const { id } = session.requestConfirm("plan", "1. Open the page");
  passMinutes(20);
  await session.confirmations.wait(id, 0);
  passMinutes(20);
  assert.equal(manager.get(OWN), session, "an agent still waiting keeps its card past 30 minutes");
  passMinutes(11);
  assert.equal(session.confirmations.view(), null, "nobody waits for it any more: expired");
  passMinutes(2.1);
  assert.equal(manager.get(OWN), null);
});

test("an agent that creates a key takes no picture of the screen", async (t) => {
  const { call, creating } = await serve(t);
  creating.add(OWN);
  const refused = await call("GET", screenOf(OWN, "/screenshot"), { agent: OWN });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Pictures of the page are off/);
  creating.delete(OWN);
  assert.equal((await call("GET", screenOf(OWN, "/screenshot"), { agent: OWN })).status, 200);
});

test("what the screen answers to an agent carries no key, errors included", async (t) => {
  const { call, manager } = await serve(t);
  const key = "zrk_0123456789abcdef0123456789abcdef";
  const session = await manager.acquire(OWN);
  session.act = async (_actor, action) => { if (action.type === "read") return { action: "read", page: { title: key, text: `Key ${key}`, controls: [{ label: key }] } }; throw Object.assign(new Error(`No control. It has: ${key.slice(0, 26)} | Copy`), { statusCode: 404 }); };
  for (const [type, status] of [["read", 200], ["click", 404]]) {
    const reply = await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: { type } });
    assert.equal(reply.status, status);
    assert.match(JSON.stringify(reply.body), /secret hidden/);
    assert.ok(!JSON.stringify(reply.body).includes(key.slice(0, 24)));
  }
});

// Known by its prefix, known only by the words around it on the page, and known by nothing (an agent that creates a key).
const SHOWN_KEYS = [
  { shape: "known prefix", key: "zrk_0123456789abcdef0123456789abcdef", around: "Welcome" },
  { shape: "announced by the page", key: "xK3vR9mQz7LpT2wYb8NcJd4Fh", around: "API key: " },
  { shape: "unknown, no word around it", key: "q8ZtR4mXw2KpL9vYb7NcJd3FhG6sTa", around: "Consumer value, shown a single time ", isCreator: true },
];
for (const { shape, key, around, isCreator } of SHOWN_KEYS) test(`a click by name gives the agent no key: ${shape}`, async (t) => {
  const { call, manager, creating } = await serve(t);
  if (isCreator) creating.add(OWN);
  const session = await manager.acquire(OWN);
  const control = (label, y) => ({ tag: "button", type: "", label, x: 400, y, width: 200, height: 40 });
  const show = (...controls) => { session.driver.readPage = async () => ({ title: "Keys", url: "", text: `${around}${key}`, controls }); };
  const click = async (label) => {
    const reply = await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: { type: "click", label } });
    const said = JSON.stringify(reply.body);
    assert.match(said, /secret hidden/, said);
    for (const part of [key, key.slice(0, 20)]) assert.ok(!said.includes(part), said);
    return reply;
  };
  show(control(key, 300), control("Done", 500));
  const absent = await click("Nothing like it");
  assert.equal(absent.status, 404);
  assert.match(absent.body.error, /It has: \[secret hidden[^|]*\| Done/);
  show(control(`Copy ${key}`, 300), control(`Copy ${key}`, 500));
  const several = await click("Copy");
  assert.match(several.body.error, /2 controls match "Copy": \[button\] Copy \[secret hidden/);
  show(control(`Copy ${key}`, 300));
  const found = await click("Copy");
  assert.equal(found.status, 200);
  assert.match(found.body.step.control.label, /^Copy \[secret hidden/);
});

test("macOS launchers are off limits by bundle id, and the refusal says how to go on", async () => {
  const { deniedWindow } = await import("./deny.js");
  for (const appId of ["com.apple.Spotlight", "com.apple.apps.launcher", "com.apple.launchpad.launcher", "com.apple.dock", "com.runningwithcrayons.Alfred", "com.raycast.macos"]) assert.equal(deniedWindow({ app: "x", appId, title: "x" }), "launcher", appId);
  for (const appId of ["com.apple.finder", "com.apple.TextEdit", "com.apple.docker", "com.example.dock"]) assert.equal(deniedWindow({ app: "Dock", appId, title: "Spotlight" }), null, appId);

  const driver = fakeDriver();
  const spotlight = { id: 0, title: "Spotlight", app: "Spotlight", appId: "com.apple.Spotlight", isActive: true };
  driver.windows = async () => [spotlight];
  const session = new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" });
  await session.start();
  for (const action of [{ type: "press", key: "Enter" }, { type: "type", text: "terminal" }, { type: "click", x: 5, y: 5 }]) await assert.rejects(session.act("agent", action), { statusCode: 403, message: /focus <id>.*open <url>/ }, action.type);
  await session.act("agent", { type: "press", key: "Escape" });
  // A terminal under the launcher stays protected from Escape too.
  driver.windows = async () => [{ ...spotlight, appId: "com.apple.Terminal", app: "Terminal", title: "zsh" }];
  await assert.rejects(session.act("agent", { type: "press", key: "Escape" }), { statusCode: 403 });
  await session.close();
});

test("macOS tools that run commands are off limits like terminals, a document named after them is not", async () => {
  const { deniedWindow, DENIED_WINDOW } = await import("./deny.js");
  for (const appId of ["com.apple.ScriptEditor2", "com.apple.Automator", "com.apple.shortcuts"]) {
    for (const ownTerminal of [false, true]) assert.equal(deniedWindow({ app: "Raccourcis", appId, title: "x" }, { ownTerminal }), "terminal", appId);
  }
  for (const title of ["Shortcuts", "Automator", "Script Editor"]) assert.equal(deniedWindow({ app: "TextEdit", appId: "com.apple.TextEdit", title }), null, title);

  const driver = fakeDriver();
  driver.windows = async () => [{ id: 1, title: "Sans titre", app: "Éditeur de script", appId: "com.apple.ScriptEditor2", isActive: true }];
  const session = new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" });
  await session.start();
  await assert.rejects(session.act("agent", { type: "type", text: "do shell script" }), { statusCode: 403, message: DENIED_WINDOW });
  await session.close();
});

test("on macOS a terminal stays off limits even when the agent opened it; other systems are unchanged", async () => {
  const browser = { id: 1, title: "Files", app: "Finder", appId: "com.apple.finder", isActive: true };
  const terminal = { id: 9, title: "zsh", app: "Terminal", appId: "com.apple.Terminal", isActive: true };
  for (const keepsOwnTerminalsOff of [true, false]) {
    const driver = { ...fakeDriver(), keepsOwnTerminalsOff };
    driver.windows = async () => [browser];
    const session = new ScreenSession({ sessionId: OWN, driver, mode: "autonomous" });
    await session.start();
    await session.act("agent", { type: "click", x: 5, y: 5 });
    driver.windows = async () => [terminal, { ...browser, isActive: false }];
    const click = session.act("agent", { type: "click", x: 5, y: 5 });
    if (keepsOwnTerminalsOff) await assert.rejects(click, { statusCode: 403 });
    else await click;
    await session.close();
  }
});

test("only an agent's action or screenshot may wake a sleeping display, never someone who watches", async () => {
  for (const look of [(session) => session.act("agent", { type: "press", key: "Enter" }), (session) => session.screenshot()]) {
    const { driver, session } = await openSession();
    const asked = [];
    driver.isScreenLocked = true;
    driver.isLocked = async ({ canWake = false } = {}) => { asked.push(canWake); if (canWake) driver.isScreenLocked = false; return driver.isScreenLocked; };
    driver.capture = async () => { if (driver.isScreenLocked) throw new Error("asleep"); return { widthPx: 8, heightPx: 8, data: Buffer.alloc(256) }; };
    let isShownLocked = false;
    const leave = session.subscribe((type, data) => { if (type === "state") isShownLocked = data.isScreenLocked; });
    for (let n = 0; n < 200 && !isShownLocked; n += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
    leave();
    assert.ok(isShownLocked && asked.length && !asked.includes(true), String(asked));
    await look(session);
    assert.ok(asked.includes(true));
    await session.close();
  }
});

test("the display is kept awake only while the agent has the screen: not taken back, done or stopped", async (t) => {
  const { call, manager } = await serve(t);
  const held = [];
  manager.pick = () => ({ driver: { ...fakeDriver(), keepAwake: (isOn) => { held.push(isOn); } }, reason: null });
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  assert.equal(held.at(-1), true);
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "user" } });
  assert.equal(held.at(-1), false);
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "agent" } });
  assert.equal(held.at(-1), true);
  await call("DELETE", screenOf(OWN), { agent: OWN });
  assert.equal(held.at(-1), false);
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  assert.equal(held.at(-1), true);
  await manager.stop(OWN);
  assert.equal(held.at(-1), false);
});
