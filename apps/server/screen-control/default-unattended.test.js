// SPDX-License-Identifier: AGPL-3.0-only
// "Full autonomy (unsafe)" as the default mode: who gives it, which agents it reaches, and how it ends.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { quietState } from "../backup/restore.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { SessionStore } from "../session-store.js";
import { ScreenControl } from "./manager.js";
import { storePauses } from "./pause.js";
import { screenPermission } from "./permission.js";
import { isWaived, newDefaultGrant, newGrant, storeGrants, validDefaultGrant } from "./unattended.js";

const HOUR_MS = 3_600_000;
const URL_ALL = "/api/screen-control/unattended";

async function setup(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-default-unattended-"));
  const store = new SessionStore(path.join(dataDir, "sessions.json"));
  const features = new SessionStore(path.join(dataDir, "features.json"));
  await features.set("computerControl", { enabled: true, allAgents: true, defaultMode: "supervised" });
  for (const [id, entry] of Object.entries({
    plain: { name: "Plain" }, child: { name: "Child", creatorId: "plain" }, strict: { name: "Strict" }, off: { name: "Off", screenControl: false }, old: { name: "Old", archived: true },
    webhook: { name: "Webhook", screenControl: true, isOutside: true }, shell: { name: "Shell", assistant: "shell" }, foreign: { name: "Foreign", screenControl: true, profileId: "guest" },
  })) await store.set(id, entry);
  await features.set("computerControlModes", { strict: "supervised" });
  const clock = { aheadMs: 0 };
  const pressed = [];
  const nothing = async () => {};
  const driver = {
    open: nothing, close: () => {}, move: nothing, releaseAll: nothing, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), isPasswordFocused: async () => false,
    windows: async () => [{ id: 1, title: "Notes", app: "notes", x: 0, y: 0, width: 1280, height: 800, isActive: true }], press: async (key) => { pressed.push(key); }, banner: () => {},
  };
  const setting = () => features.get("computerControl") || {};
  const change = (next) => features.set("computerControl", { ...setting(), ...next });
  const start = (sessions = store, settings = features) => new ScreenControl({
    dataDir, presenceCheckMs: 0, now: () => Date.now() + clock.aheadMs, isMasterOn: () => setting().enabled === true,
    isEnabled: (id) => Boolean(screenPermission(sessions.get(id), null, "owner", { allAgents: setting().allAgents, isOutside: () => Boolean(sessions.get(id)?.isOutside) })),
    pauses: storePauses(sessions), grants: storeGrants(sessions), nameOf: (id) => sessions.get(id)?.name, getMode: (id) => settings.get("computerControlModes")?.[id],
    saveMode: (id, mode) => settings.set("computerControlModes", { ...settings.get("computerControlModes"), [id]: mode }), forgetModes: (ids) => settings.set("computerControlModes", Object.fromEntries(Object.entries(settings.get("computerControlModes") || {}).filter(([id]) => !ids.includes(id)))), getDefaultMode: () => settings.get("computerControl")?.defaultMode,
    getDefaultGrant: () => settings.get("computerControl")?.defaultUnattended, setDefaultGrant: (defaultUnattended) => settings.set("computerControl", { ...settings.get("computerControl"), defaultUnattended: defaultUnattended || undefined }),
    isCovered: (id) => Boolean(sessions.get(id)) && !sessions.get(id).archived && !sessions.get(id).isOutside, pick: () => ({ driver, reason: null }),
  });
  const manager = start();
  const app = express().use(express.json()).use((request, _response, next) => {
    const who = request.headers["x-who"] || "person";
    request.profile = { id: who === "guest" ? "guest" : "owner" };
    if (["person", "guest"].includes(who)) request.rawSessionToken = "login";
    else if (who === "api-token") request.apiTokenId = "token";
    else if (who === "plugin") Object.assign(request, { rawSessionToken: "x", pluginApiId: "shop" });
    else if (who === "chat") Object.assign(request, { rawSessionToken: "x", channelApiId: "telegram" });
    else if (who === "master-key") Object.assign(request, { rawSessionToken: "key", masterAuthenticated: true });
    else request.agentSessionId = who;
    next();
  });
  app.use(screenControlRoutes({
    screenControl: manager, store, projects: { get: () => null }, primaryProfileId: "owner", sessionVisible: () => true, isAllAgents: () => setting().allAgents === true, setAllAgents: (allAgents) => change({ allAgents }),
    setEnabled: (id, isEnabled) => store.set(id, { ...store.get(id), screenControl: isEnabled }), setProjectEnabled: nothing, setMaster: (enabled) => change({ enabled }), getDefaultMode: () => manager.defaultMode(), setDefaultMode: (defaultMode) => change({ defaultMode }),
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    await manager.closeAll();
    clearInterval(manager.sweeper);
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await store.queue;
    await features.queue;
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const call = async (method, url, body, who = "person", headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", "x-who": who, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const allow = (body = {}, who, headers) => call("PUT", URL_ALL, { confirmed: true, duration: "until-off", ...body }, who, headers);
  const confirm = (id, kind) => call("POST", `/api/sessions/${id}/screen/confirm`, { kind, summary: "Do it" }, id);
  const press = (id, intent) => call("POST", `/api/sessions/${id}/screen/action`, { type: "press", key: "Enter", ...(intent ? { intent } : {}) }, id);
  const computer = async () => (await call("GET", "/api/screen-control")).body.computer;
  const modes = () => Object.fromEntries(Object.keys(store.all()).map((id) => [id, manager.modeOf(id)]));
  return { call, allow, confirm, press, computer, modes, manager, store, features, clock, pressed, start, dataDir };
}

test("only the signed-in owner turns it on, after confirming", async (t) => {
  const { allow, call, features, manager } = await setup(t);
  for (const who of ["plain", "api-token", "plugin", "chat", "master-key", "guest"]) assert.equal((await allow({}, who)).status, 403, who);
  assert.equal((await allow({}, "person", { "x-noyau-caller": "plain" })).status, 403);
  for (const body of [{ confirmed: false }, { confirmed: "yes" }, { duration: "1y" }, { duration: "constructor" }]) assert.equal((await allow(body)).status, 400, JSON.stringify(body));
  assert.equal((await call("PUT", "/api/screen-control/default-mode", { mode: "unattended" })).status, 400, "never by the ordinary mode route");
  assert.throws(() => manager.setMode("plain", "unattended"), /Mode is one of/);
  assert.equal(features.get("computerControl").defaultUnattended, undefined);
  assert.equal((await call("DELETE", URL_ALL, null, "plain")).status, 403);
});

test("the owner's own agents, today's and tomorrow's; never a member's, one that others can write to, or one turned off", async (t) => {
  const { allow, modes, store, computer, manager } = await setup(t);
  const reply = await allow();
  assert.equal(reply.status, 200);
  assert.deepEqual(modes(), { plain: "unattended", child: "unattended", strict: "supervised", off: "supervised", old: "supervised", webhook: "supervised", shell: "supervised", foreign: "supervised" });
  await store.set("tomorrow", { name: "Tomorrow" });
  assert.equal(manager.modeOf("tomorrow"), "unattended");
  const view = await computer();
  assert.deepEqual([view.defaultMode, view.defaultUnattended, view.defaultReach], ["unattended", { untilMs: null, pays: false }, { agents: 3, ownMode: 1, canJoin: 1 }]);
  // Looked up each time: an agent shared since is out of it at once.
  await store.set("tomorrow", { name: "Tomorrow", isOutside: true });
  assert.equal(manager.modeOf("tomorrow"), "supervised");
  assert.equal(manager.modeOf("unknown"), "supervised");
});

test("nothing is asked but a payment, whatever was sent or written in the settings", async (t) => {
  const { allow, confirm, press, features, pressed } = await setup(t);
  await allow({ pays: true });
  assert.equal((await confirm("plain", "plan")).body.status, "approved");
  for (const kind of ["delete", "publish", "sign-in", "system"]) {
    assert.equal((await confirm("plain", kind)).body.status, "approved", kind);
    assert.equal((await press("plain", kind)).status, 200, kind);
  }
  assert.equal(pressed.length, 4);
  await features.set("computerControl", { ...features.get("computerControl"), defaultUnattended: { atMs: Date.now(), untilMs: null, pays: true } });
  assert.match((await press("plain", "pay")).body.error, /one-tap confirmation/);
  assert.equal((await confirm("plain", "pay")).body.status, "pending");
  assert.equal(pressed.length, 4);
});

test("a mode of its own wins, chosen before or after", async (t) => {
  const { allow, press, call, manager, computer } = await setup(t);
  await allow();
  assert.match((await press("strict")).body.error, /show your plan first/);
  assert.equal((await call("PUT", "/api/sessions/child/screen/mode", { mode: "supervised" })).status, 200);
  assert.equal(manager.modeOf("child"), "supervised");
  assert.equal((await call("DELETE", "/api/sessions/plain/screen/unattended")).body.mode, "supervised", "ended for this one agent, it does not come back from the default");
  assert.deepEqual((await computer()).defaultReach, { agents: 0, ownMode: 3, canJoin: 3 });
});

test("\"Apply to them too\": the signed-in owner only, while it is on; a stopped agent stays stopped", async (t) => {
  const { allow, call, press, manager, store, features, computer } = await setup(t);
  const join = (who = "person", body = { confirmed: true }, headers) => call("POST", `${URL_ALL}/join`, body, who, headers);
  assert.equal((await join()).status, 409, "not while the default is another mode");
  assert.equal(manager.modeOf("strict"), "supervised");
  await store.set("busy", { name: "Busy" });
  await features.set("computerControlModes", { strict: "supervised", busy: "supervised", webhook: "supervised", foreign: "supervised", off: "supervised" });
  await allow();
  await press("busy");
  await call("POST", "/api/sessions/busy/screen/stop");
  await press("strict");
  for (const who of ["plain", "strict", "api-token", "plugin", "chat", "master-key", "guest"]) assert.equal((await join(who)).status, 403, who);
  assert.equal((await join("person", { confirmed: true }, { "x-noyau-caller": "strict" })).status, 403);
  assert.equal((await join("person", {})).status, 400);
  assert.deepEqual((await computer()).defaultReach, { agents: 2, ownMode: 2, canJoin: 1 });

  assert.deepEqual((await join()).body.defaultReach, { agents: 3, ownMode: 1, canJoin: 0 });
  assert.equal(manager.modeOf("strict"), "unattended");
  assert.equal((await press("strict", "delete")).status, 200);
  assert.deepEqual([manager.isPaused("busy"), manager.modeOf("busy")], [true, "supervised"]);
  assert.deepEqual(features.get("computerControlModes"), { busy: "supervised", webhook: "supervised", foreign: "supervised", off: "supervised" });
  await call("DELETE", URL_ALL);
  assert.equal(manager.modeOf("strict"), "supervised", "then the ordinary default");
});

test("one tap ends it everywhere, for an agent at work and for those that had it one by one", async (t) => {
  const { allow, call, press, confirm, manager } = await setup(t);
  await allow();
  await call("PUT", "/api/sessions/strict/screen/unattended", { confirmed: true, duration: "until-off" });
  assert.equal((await press("plain", "delete")).status, 200);
  await confirm("plain", "delete");
  assert.equal(manager.active().mode, "unattended");
  const ended = await call("DELETE", URL_ALL);
  assert.deepEqual([ended.status, ended.body.defaultMode, ended.body.defaultUnattended], [200, "supervised", undefined]);
  assert.equal(manager.active().mode, "supervised");
  assert.match((await press("plain", "delete")).body.error, /show your plan first|one-tap confirmation/);
  assert.equal(manager.modeOf("strict"), "supervised");
});

test("another default mode, or computer control turned off, ends it for good", async (t) => {
  const { allow, call, computer, features } = await setup(t);
  await allow();
  assert.equal((await call("PUT", "/api/screen-control/default-mode", { mode: "autonomous" })).body.defaultMode, "autonomous");
  await allow();
  await call("PUT", "/api/screen-control/enabled", { enabled: false });
  assert.equal((await allow()).status, 409, "not while computer control is off");
  await call("PUT", "/api/screen-control/enabled", { enabled: true });
  assert.equal((await computer()).defaultMode, "autonomous");
  assert.equal(features.get("computerControl").defaultUnattended, undefined);
});

test("the agent a person stops leaves it, with those it created; the others keep it", async (t) => {
  const { allow, call, press, store, manager } = await setup(t);
  await store.set("other", { name: "Other" });
  await allow();
  await press("plain");
  await call("POST", "/api/sessions/plain/screen/stop");
  await call("POST", "/api/sessions/plain/screen/resume");
  assert.deepEqual(["plain", "child", "other"].map((id) => manager.modeOf(id)), ["supervised", "supervised", "unattended"]);
});

test("it ends at its time, in the middle of a task, and holds through a restart but not a restore", async (t) => {
  const { allow, press, clock, manager, start, features, store } = await setup(t);
  await allow({ duration: "8h" });
  await features.queue;
  await store.queue;
  const [savedFeatures, savedSessions] = [new SessionStore(features.file), new SessionStore(store.file)];
  await savedFeatures.load();
  await savedSessions.load();
  const again = start(savedSessions, savedFeatures);
  t.after(() => clearInterval(again.sweeper));
  assert.equal(again.modeOf("plain"), "unattended");
  assert.equal(JSON.parse(JSON.stringify(quietState("features.json", features.all()))).computerControl.defaultUnattended, undefined);

  clock.aheadMs = 8 * HOUR_MS - 60_000;
  assert.equal((await press("plain", "delete")).status, 200);
  clock.aheadMs = 8 * HOUR_MS + 1000;
  assert.match((await press("plain", "delete")).body.error, /show your plan first|one-tap confirmation/);
  manager.sweep();
  assert.equal(manager.active().mode, "supervised");
  assert.equal(features.get("computerControl").defaultUnattended, undefined);
  for (const damaged of [{}, true, { untilMs: null }, { atMs: 1 }, { atMs: 1, untilMs: "never" }]) {
    await features.set("computerControl", { ...features.get("computerControl"), defaultUnattended: damaged });
    assert.equal(manager.modeOf("plain"), "supervised", JSON.stringify(damaged));
  }
});

test("the default gives every right of a grant to one agent, except the payment", () => {
  const byName = newGrant("plain", { duration: "until-off", pays: true });
  const byDefault = validDefaultGrant(newDefaultGrant({ duration: "until-off", pays: true }), Date.now());
  for (const kind of ["delete", "publish", "sign-in", "system", "accept"]) assert.equal(isWaived(byDefault, kind), isWaived(byName, kind), kind);
  assert.equal(isWaived(byName, "pay"), true);
  assert.equal(isWaived(byDefault, "pay"), false);
  assert.equal(isWaived(validDefaultGrant({ ...newDefaultGrant({ duration: "until-off" }), pays: true }, Date.now()), "pay"), false, "whatever is stored");
});

test("a default turned on before terms were in its warning does not cover them, until the owner turns it on again", async (t) => {
  const { allow, confirm, press, features, pressed } = await setup(t);
  await allow();
  const setting = features.get("computerControl");
  const { accepts, ...older } = setting.defaultUnattended;
  assert.equal(accepts, true);
  await features.set("computerControl", { ...setting, defaultUnattended: older });
  assert.match((await confirm("plain", "accept")).body.error, /hand over with ask/);
  assert.equal((await press("plain", "accept")).status, 403);
  assert.deepEqual(pressed, []);
  assert.equal((await press("plain", "delete")).status, 200, "what it did cover stays");
  await allow();
  assert.equal((await confirm("plain", "accept")).body.status, "approved");
  assert.equal((await press("plain", "accept")).status, 200);
});
