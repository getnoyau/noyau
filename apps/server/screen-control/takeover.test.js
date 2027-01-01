// SPDX-License-Identifier: AGPL-3.0-only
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

async function serve(t, { now } = {}) {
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
    ...(now ? { now } : {}), dataDir, presenceCheckMs: 0, getMode: () => "autonomous", isMasterOn: () => master.on, canRequest: (id) => entries[id]?.screenControl !== false, isEnabled: (id) => Boolean(screenPermission(entries[id], projects[entries[id]?.projectId], "owner")),
    chromeHolder: () => chrome.holder,
    openPage: async (_id, url) => new URL(url).origin,
    pick: () => (availability.reason ? { driver: null, reason: availability.reason } : { driver: drivers[drivers.push(fakeDriver()) - 1], reason: null }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.agentSessionId = request.headers["x-agent"] || undefined;
    request.profile = { id: request.headers["x-profile"] || "owner" };
    request.rawSessionToken = request.headers["x-session"];
    next();
  });
  const creating = new Set();
  app.use(screenControlRoutes({
    isCreatingKey: (id) => creating.has(id), screenControl: manager, store: { get: (id) => entries[id] || null }, projects: { get: (id) => projects[id] }, setProjectEnabled: async (id, isEnabled) => { projects[id].screenControl = isEnabled; }, primaryProfileId: "owner", sessionVisible: () => true,
    setEnabled: async (id, isEnabled) => { entries[id].screenControl = isEnabled; }, tellAgent: (id) => told.push(id),
    setMaster: async (isEnabled) => { master.on = isEnabled; }, notifyEnable: (id) => told.push(`enable:${id}`),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message, ...(error.publicCode ? { code: error.publicCode } : {}) }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    await manager.closeAll();
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const call = async (method, url, { agent, profile, session, caller, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...(agent ? { "x-agent": agent } : {}), ...(profile ? { "x-profile": profile } : {}), ...(session ? { "x-session": session } : {}), ...(caller ? { "x-noyau-caller": caller } : {}) }, body: body ? JSON.stringify(body) : undefined });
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

test("a tap macOS refuses is told to the person in their words, and to the agent in its own", async (t) => {
  const { call, manager } = await serve(t);
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  const session = manager.get(OWN);
  session.driver.button = async () => { throw Object.assign(new Error("never answer it"), { statusCode: 409, code: "consent" }); };
  const click = { type: "click", x: 10, y: 10 };
  const agent = await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: click });
  assert.deepEqual([agent.status, agent.body.code], [409, undefined]);
  assert.match(agent.body.error, /never answer it/);
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "user" } });
  const person = await call("POST", screenOf(OWN, "/action"), { body: click });
  assert.deepEqual([person.status, person.body.code], [409, "consent"]);
  assert.match(person.body.error, /answer it on the computer itself/);
});

test("only a signed-in person's own click is marked as theirs", async (t) => {
  let laterMs = 0;
  const { call, manager } = await serve(t, { now: () => Date.now() + laterMs });
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  const session = manager.get(OWN);
  const presses = [];
  session.driver.button = async (_name, isDown, options) => { if (isDown) presses.push(options?.isByPerson === true); };
  const click = { type: "click", x: 10, y: 10, isByPerson: true };
  const act = (from) => call("POST", screenOf(OWN, "/action"), { ...from, body: click });
  await act({ agent: OWN });
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "user" } });
  laterMs = 60_000;
  await act({});
  await act({ session: "cookie-session" });
  await act({ session: "cookie-session", caller: "a-script" });
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "agent" } });
  // Its next click, once it has looked again.
  await call("GET", screenOf(OWN, "/screenshot"), { agent: OWN });
  await act({ agent: OWN });
  assert.deepEqual(presses, [false, false, true, false, false]);
});

test("a person's click counts as theirs only once no agent has touched this computer for a moment", async (t) => {
  let laterMs = 0;
  const { call, manager, chrome } = await serve(t, { now: () => Date.now() + laterMs });
  const presses = [];
  const click = { type: "click", x: 10, y: 10 };
  const tap = () => call("POST", screenOf(OWN, "/action"), { session: "cookie-session", body: click });
  await call("GET", screenOf(OWN, "/screenshot"), { agent: OWN });
  const session = manager.get(OWN);
  // As the helper does: a window of macOS under the pointer lets only a person's own click through.
  session.driver.button = async (_name, isDown, options) => {
    if (!isDown) return;
    presses.push(options?.isByPerson === true);
    if (session.controller === "user" && !options?.isByPerson) throw Object.assign(new Error("never answer it"), { statusCode: 409, code: "consent" });
  };
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "user" } });
  assert.equal((await tap()).status, 200, "the person alone");

  await call("POST", screenOf(OWN, "/control"), { body: { controller: "agent" } });
  await call("GET", screenOf(OWN, "/screenshot"), { agent: OWN });
  await call("POST", screenOf(OWN, "/action"), { agent: OWN, body: PRESS });
  await call("POST", screenOf(OWN, "/control"), { body: { controller: "user" } });
  for (const afterMs of [200, 2500]) {
    laterMs = manager.agentInputAtMs + afterMs - Date.now();
    const early = await tap();
    assert.deepEqual([early.status, early.body.code], [409, "consent-later"], `${afterMs} ms after the agent`);
    assert.match(early.body.error, /Try again in a moment/);
  }
  laterMs = manager.agentInputAtMs + 4000 - Date.now();
  assert.equal((await tap()).status, 200);

  chrome.holder = OTHER;
  assert.deepEqual([(await tap()).body.code], ["consent-busy"]);
  chrome.holder = null;
  manager.personClickRefusal = () => { throw new Error("unknown"); };
  assert.equal((await tap()).body.code, "consent-later", "a check that fails refuses");
  assert.deepEqual(presses, [true, false, false, true, false, false]);
});
