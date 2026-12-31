// SPDX-License-Identifier: AGPL-3.0-only
// "Full autonomy (unsafe)": who may turn it on, what it no longer asks, what it still does, and how it ends.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { quietState } from "../backup/restore.js";
import { ComputerTasks } from "../computer-tasks.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { SessionStore } from "../session-store.js";
import { ScreenControl } from "./manager.js";
import { storePauses } from "./pause.js";
import { bannerName, storeGrants } from "./unattended.js";

const OWN = "noyau-agent-own";
const CHILD = "noyau-agent-child";
const FOREIGN = "noyau-agent-foreign";
const HOUR_MS = 3_600_000;
const NOTES = { id: 1, title: "Notes", app: "notes" };
const CHECKOUT = { id: 2, title: "Checkout - Shop", app: "chrome" };
const PRIVACY = { id: 3, title: "Privacy", app: "gnome-control-center", appId: "org.gnome.Settings" };

async function setup(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-unattended-"));
  const store = new SessionStore(path.join(dataDir, "sessions.json"));
  await store.set(OWN, { name: "Own", screenControl: true });
  await store.set(CHILD, { name: "Child", screenControl: true, creatorId: OWN });
  await store.set(FOREIGN, { name: "Foreign", screenControl: true, profileId: "guest" });
  const clock = { aheadMs: 0 };
  const front = { window: NOTES, isPassword: false };
  const pressed = [];
  const banners = [];
  const notified = [];
  const own = {};
  const setting = { defaultMode: "autonomous", master: true };
  const nothing = async () => {};
  const driver = {
    open: nothing, close: () => {}, move: nothing, releaseAll: nothing, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }),
    isPasswordFocused: async () => front.isPassword, windows: async () => [{ x: 0, y: 0, width: 1280, height: 800, isActive: true, ...front.window }],
    press: async (key) => { pressed.push(key); }, type: async (text) => { pressed.push(text); }, button: async (_name, isDown) => { if (isDown) pressed.push("click"); }, banner: (info) => banners.push(info?.name ?? null),
  };
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, now: () => Date.now() + clock.aheadMs, isEnabled: (id) => store.get(id)?.screenControl === true, isMasterOn: () => setting.master,
    pauses: storePauses(store), grants: storeGrants(store), nameOf: (id) => store.get(id)?.name, getMode: (id) => own[id], saveMode: (id, mode) => { own[id] = mode; }, getDefaultMode: () => setting.defaultMode, pick: () => ({ driver, reason: null }),
  });
  const app = express().use(express.json()).use((request, _response, next) => {
    const who = request.headers["x-who"] || "person";
    request.profile = { id: who === "guest" ? "guest" : "owner" };
    if (["person", "guest"].includes(who)) request.rawSessionToken = "login";
    if (who === "agent") request.agentSessionId = request.headers["x-agent"] || OWN;
    if (who === "api-token") request.apiTokenId = "token";
    if (who === "plugin") Object.assign(request, { rawSessionToken: "x", pluginApiId: "shop" });
    if (who === "chat") Object.assign(request, { rawSessionToken: "x", channelApiId: "telegram" });
    if (who === "master-key") Object.assign(request, { rawSessionToken: "key", masterAuthenticated: true });
    next();
  });
  app.use(screenControlRoutes({
    screenControl: manager, store, projects: { get: () => null }, primaryProfileId: "owner", sessionVisible: () => true, notifyConfirm: async (id, card) => { notified.push(card.kind); },
    setEnabled: (id, isEnabled) => store.set(id, { ...store.get(id), screenControl: isEnabled }), setMaster: async (isOn) => { setting.master = isOn; }, setProjectEnabled: nothing, getDefaultMode: () => setting.defaultMode, setDefaultMode: async (mode) => { setting.defaultMode = mode; },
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
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const call = async (method, url, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const base = (id) => `/api/sessions/${id}/screen`;
  const allow = (body = {}, headers = {}, id = OWN) => call("PUT", `${base(id)}/unattended`, { confirmed: true, ...body }, headers);
  const asAgent = (method, rest, body, id = OWN) => call(method, `${base(id)}${rest}`, body, { "x-who": "agent", "x-agent": id });
  const act = (action, id = OWN) => asAgent("POST", "/action", action, id);
  const press = (intent, id = OWN) => act({ type: "press", key: "Enter", ...(intent ? { intent } : {}) }, id);
  return { call, base, allow, asAgent, act, press, driver, manager, store, clock, front, pressed, banners, notified, own, setting };
}

const KINDS = ["delete", "publish", "sign-in", "system"];

for (const kind of KINDS) {
  test(`${kind}: a card without the mode, none with it, and the log says what was done`, async (t) => {
    const { allow, press, asAgent, pressed, notified, manager } = await setup(t);
    assert.match((await press(kind)).body.error, /one-tap confirmation/);
    const asked = await asAgent("POST", "/confirm", { kind, summary: "Do it" });
    assert.equal(asked.body.status, "pending");
    await asAgent("DELETE", `/confirm/${asked.body.id}`);
    assert.deepEqual([pressed, notified], [[], [kind]]);

    assert.equal((await allow()).status, 200);
    const waived = await asAgent("POST", "/confirm", { kind, summary: "Do it for real" });
    assert.equal(waived.body.status, "approved");
    assert.equal((await asAgent("GET", `/confirm/${waived.body.id}`)).body.status, "approved");
    assert.equal(manager.active().confirm, null);
    assert.deepEqual(notified, [kind], "nobody is called for it");
    assert.equal((await press(kind)).status, 200);
    assert.equal((await press(kind)).status, 200, "each time, not once");
    const logged = manager.get(OWN).steps.filter((step) => step.action === "unasked");
    assert.deepEqual(logged.map((step) => [step.kind, step.note]), [[kind, "Do it for real"], [kind, undefined]]);
    assert.equal(manager.active().unattended.count, 2);
  });
}

test("accept: never a card, refused without the mode, logged with it, and an older grant does not cover it", async (t) => {
  const { allow, press, asAgent, notified, manager, store, call, base } = await setup(t);
  const accept = (summary) => asAgent("POST", "/confirm", { kind: "accept", summary });
  assert.match((await accept("The terms of shop.example")).body.error, /not on: hand over with ask/);
  assert.equal((await press("accept")).status, 403);
  await allow({ duration: "until-off" });
  assert.match((await accept(" ")).body.error, /Say what you accept/);
  assert.equal((await accept("The terms of shop.example")).body.status, "approved");
  assert.equal((await press("accept")).status, 200);
  const logged = manager.get(OWN).steps.filter((step) => step.action === "unasked").map((step) => [step.kind, step.note]);
  assert.deepEqual(logged, [["accept", "The terms of shop.example"]]);
  const { accepts, ...older } = store.get(OWN).screenUnattended;
  assert.equal(accepts, true);
  await store.setHeld(OWN, "screenUnattended", older);
  assert.match((await accept("More terms")).body.error, /hand over with ask/, "its owner never read that line of the warning");
  assert.equal((await press("accept")).status, 403);
  await allow({ duration: "until-off" });
  await call("DELETE", `${base(OWN)}/unattended`);
  assert.equal((await press("accept")).status, 403);
  assert.deepEqual(notified, []);
});

test("accept covers nothing else: a window that pays, deletes, signs in or changes the system wants its own word", async (t) => {
  const { allow, act, press, front, pressed, manager, driver } = await setup(t);
  await allow({ duration: "until-off" });
  const refused = async (kind, action = {}) => assert.match((await act({ type: "press", key: "Enter", intent: "accept", ...action })).body.error, new RegExp(`You declared accept, but this window needs another approval.*confirm ${kind}`, "s"));
  front.window = CHECKOUT;
  await refused("pay");
  assert.match((await press("pay")).body.error, /one-tap confirmation/, "and the payment still waits for its card");
  front.window = { id: 4, title: "Delete your account - Shop", app: "chrome" };
  await refused("delete");
  front.window = PRIVACY;
  await refused("system");
  front.window = { id: 5, title: "Shop", app: "chrome" };
  const TERMS = { tag: "input", type: "checkbox", label: "I agree to the terms", x: 300, y: 200, width: 20, height: 20 };
  const SIGN_IN = { tag: "button", label: "Sign in", x: 300, y: 300, width: 100, height: 40 };
  driver.readPage = async () => ({ title: "Shop", controls: [{ tag: "input", type: "password", label: "Password", x: 300, y: 250, width: 200, height: 30 }, TERMS, SIGN_IN] });
  await refused("sign-in");
  await refused("sign-in", { type: "click", key: undefined, x: SIGN_IN.x, y: SIGN_IN.y });
  await refused("sign-in", { type: "click", key: undefined, label: "Sign in" });
  assert.deepEqual(pressed, []);
  assert.equal((await act({ type: "click", x: TERMS.x, y: TERMS.y, intent: "accept" })).status, 200, "the terms on the same page");
  assert.equal((await press("sign-in")).status, 200);
  assert.deepEqual(manager.get(OWN).steps.filter((step) => step.action === "unasked").map((step) => step.kind), ["accept", "sign-in"]);
});

test("a window that needs an approval by itself: system and pay", async (t) => {
  const { allow, press, front, pressed } = await setup(t);
  await allow();
  front.window = PRIVACY;
  assert.equal((await press()).status, 200);
  assert.equal((await press("publish")).status, 200, "both are waived");
  front.window = CHECKOUT;
  assert.match((await press()).body.error, /confirm pay/);
  assert.match((await press("publish")).body.error, /needs another approval.*confirm pay/s, "a payment page is not a post because the agent says so");
  assert.equal(pressed.length, 2);
});

test("a payment keeps its card, unless its own switch was turned on", async (t) => {
  const { allow, press, asAgent, call, base, notified, manager } = await setup(t);
  await allow();
  assert.match((await press("pay")).body.error, /one-tap confirmation/);
  const card = await asAgent("POST", "/confirm", { kind: "pay", summary: "Pay 12 euros" });
  assert.equal(card.body.status, "pending");
  assert.deepEqual(notified, ["pay"]);
  await asAgent("POST", "/confirm", { kind: "delete", summary: "Delete the draft" });
  assert.equal(manager.active().confirm.id, card.body.id, "another answer does not take the card away");
  await call("POST", `${base(OWN)}/confirm/${card.body.id}/answer`, { approved: true });
  assert.equal((await press("pay")).status, 200);
  assert.match((await press("pay")).body.error, /one-tap confirmation/, "one approval, one payment");
  await allow({ pays: true });
  assert.equal((await press("pay")).status, 200);
  assert.equal(manager.get(OWN).steps.at(-1).kind, "pay");
});

test("only a signed-in owner turns it on, for their own agent, and only after confirming", async (t) => {
  const { allow, call, base, manager, setting, store } = await setup(t);
  for (const who of ["agent", "api-token", "plugin", "chat", "master-key", "guest"]) assert.equal((await allow({}, { "x-who": who })).status, 403, who);
  assert.equal((await allow({}, { "x-noyau-caller": "noyau-agent-own" })).status, 403);
  assert.equal((await allow({}, {}, FOREIGN)).status, 403);
  assert.equal((await allow({ confirmed: false })).status, 400);
  assert.equal((await allow({ confirmed: "yes" })).status, 400);
  assert.equal((await allow({ duration: "1y" })).status, 400);
  assert.equal((await call("PUT", `${base(OWN)}/mode`, { mode: "unattended" })).status, 400);
  assert.equal((await call("PUT", "/api/screen-control/default-mode", { mode: "unattended" })).status, 400);
  setting.defaultMode = "unattended";
  assert.equal(manager.modeOf(OWN), "supervised", "a default that says so gives nothing");
  assert.throws(() => manager.setMode(OWN, "unattended"), /Mode is one of/);
  await store.set(OWN, { ...store.get(OWN), screenControl: false });
  assert.equal((await allow()).status, 409);
  assert.equal(manager.grantOf(OWN), null);
});

test("a task given by voice or by a script never starts in this mode", async () => {
  const modes = [];
  const tasks = new ComputerTasks({ screenControl: { availability: () => ({ available: true }), isMasterOn: () => true, setMode: (_id, mode) => modes.push(mode) }, createAgent: async () => "task", enable: async () => {} });
  await tasks.start({ goal: "Clean up", mode: "unattended" });
  assert.deepEqual(modes, ["supervised"]);
});

test("neither the agents it creates nor a copy of its record have it", async (t) => {
  const { allow, press, manager, store } = await setup(t);
  await allow({ duration: "until-off" });
  assert.equal(manager.modeOf(CHILD), "autonomous");
  await store.set("noyau-agent-copy", { ...store.get(OWN) });
  assert.equal(manager.modeOf("noyau-agent-copy"), "autonomous");
  await manager.close(OWN);
  assert.match((await press("delete", CHILD)).body.error, /one-tap confirmation/);
  // The record's other writers can neither give it nor lose it.
  await store.set(OWN, { name: "Own", screenControl: true });
  assert.equal(manager.modeOf(OWN), "unattended");
  await store.set(CHILD, { ...store.get(CHILD), screenUnattended: { sessionId: CHILD, untilMs: null, pays: true } });
  assert.equal(manager.modeOf(CHILD), "autonomous");
});

test("one hour by default: past it, in the middle of a task, the next action asks again", async (t) => {
  const { allow, press, asAgent, clock, pressed, manager, own, banners } = await setup(t);
  own[OWN] = "autonomous";
  await allow();
  clock.aheadMs = HOUR_MS - 60_000;
  assert.equal((await press("delete")).status, 200);
  const waived = await asAgent("POST", "/confirm", { kind: "delete", summary: "Delete the next one" });
  assert.equal(waived.body.status, "approved");
  clock.aheadMs = HOUR_MS + 1000;
  assert.match((await press("delete")).body.error, /one-tap confirmation/, "an answer given on no card is worth nothing afterwards");
  assert.equal(pressed.length, 1);
  assert.equal(manager.active().mode, "autonomous", "its own mode is back");
  assert.equal(manager.get(OWN).steps.find((step) => step.isEnded)?.action, "mode");
  assert.deepEqual([banners[0], banners.at(-1)], ["Own · Full autonomy (unsafe)", "Own"]);
  assert.equal((await asAgent("POST", "/confirm", { kind: "delete", summary: "Delete" })).body.status, "pending");
});

test("eight hours, or until it is turned off", async (t) => {
  const { allow, call, base, clock, manager } = await setup(t);
  await allow({ duration: "8h" });
  clock.aheadMs = 8 * HOUR_MS - 60_000;
  assert.equal(manager.modeOf(OWN), "unattended");
  clock.aheadMs = 8 * HOUR_MS + 1000;
  assert.equal(manager.modeOf(OWN), "autonomous");
  await allow({ duration: "until-off" });
  clock.aheadMs = 9999 * HOUR_MS;
  assert.equal(manager.modeOf(OWN), "unattended");
  assert.equal((await call("DELETE", `${base(OWN)}/unattended`)).body.mode, "autonomous");
});

test("Stop, another mode and turning screen control off all end it", async (t) => {
  const { allow, call, base, press, manager, store } = await setup(t);
  const isOn = () => Boolean(manager.grants.get(OWN));
  await allow({ duration: "until-off" });
  await press();
  await call("POST", `${base(OWN)}/stop`);
  assert.equal(isOn(), false);
  await call("POST", `${base(OWN)}/resume`);
  await allow({ duration: "until-off" });
  await call("PUT", `${base(OWN)}/mode`, { mode: "supervised" });
  assert.equal(isOn(), false);
  await allow({ duration: "until-off" });
  await call("PUT", `${base(OWN)}/enabled`, { enabled: false });
  assert.equal(isOn(), false);
  await call("PUT", `${base(OWN)}/enabled`, { enabled: true });
  await allow({ duration: "until-off" });
  await call("PUT", "/api/screen-control/enabled", { enabled: false });
  assert.equal(isOn(), false);
  await call("PUT", "/api/screen-control/enabled", { enabled: true });
  await allow({ duration: "until-off" });
  await store.set(OWN, { name: "Own" });
  manager.sweep();
  assert.equal(isOn(), false, "the permission was taken back some other way");
});

test("off-limits windows, passwords and a person at the mouse stay as they were", async (t) => {
  const { allow, press, act, front, pressed, manager } = await setup(t);
  await allow({ pays: true });
  // Open before the agent came: a terminal it opened itself is its own.
  front.window = { id: 10, title: "agent@host: ~", app: "gnome-terminal-server" };
  assert.equal((await press("system")).status, 403);
  front.window = { id: 9, title: "KeePassXC", app: "keepassxc" };
  assert.equal((await press("system")).status, 403);
  front.window = NOTES;
  front.isPassword = true;
  assert.match((await act({ type: "type", text: "hello" })).body.error, /password field/);
  front.isPassword = false;
  manager.get(OWN).setController("user");
  assert.match((await press("delete")).body.error, /taken over/);
  assert.deepEqual(pressed, []);
  assert.equal(manager.get(OWN).unaskedCount, 0, "what was refused was not done");
});

test("turned on while a card waits: a waived one is answered, a payment stays", async (t) => {
  const { allow, asAgent, manager } = await setup(t);
  const card = (await asAgent("POST", "/confirm", { kind: "delete", summary: "Delete the draft" })).body;
  await allow();
  assert.equal(manager.active().confirm, null);
  assert.equal((await asAgent("GET", `/confirm/${card.id}`)).body.status, "approved");
  await manager.endUnattended(OWN);
  const pay = (await asAgent("POST", "/confirm", { kind: "pay", summary: "Pay" })).body;
  await allow();
  assert.equal(manager.active().confirm.id, pay.id);
});

test("from Supervised: no plan is asked any more, and Supervised is back afterwards", async (t) => {
  const { allow, press, own, asAgent, manager } = await setup(t);
  own[OWN] = "supervised";
  assert.match((await press()).body.error, /show your plan first/);
  await allow();
  assert.equal((await asAgent("POST", "/confirm", { kind: "plan", summary: "1. Look" })).body.status, "approved");
  assert.equal((await press()).status, 200);
  assert.equal(manager.get(OWN).unaskedCount, 0);
  await manager.endUnattended(OWN);
  assert.match((await press()).body.error, /show your plan first/);
});

test("the summary shows once the screen is closed, adds up, survives a restart and is closed by the person", async (t) => {
  const { allow, press, call, base, manager, store, clock } = await setup(t);
  const shown = async () => (await call("GET", "/api/screen-control")).body.computer.unasked;
  await allow();
  await press("delete");
  assert.deepEqual(await shown(), [], "not while it works");
  await manager.release(OWN);
  await press("delete");
  clock.aheadMs = 60_000;
  const beforeMs = Date.now() + clock.aheadMs;
  await press("publish");
  await manager.release(OWN);
  const [summary] = await shown();
  assert.ok(summary.atMs >= beforeMs && summary.atMs <= Date.now() + clock.aheadMs, "dated with its last action");
  assert.deepEqual(summary, { sessionId: OWN, count: 3, kinds: { delete: 2, publish: 1 }, atMs: summary.atMs });
  assert.equal((await manager.history(OWN)).find((step) => step.action === "unasked-summary").count, 2);
  await store.queue;
  const again = new SessionStore(store.file);
  await again.load();
  assert.equal(storeGrants(again).done(OWN).count, 3);
  assert.equal(storeGrants(again).get(OWN).sessionId, OWN);
  assert.equal((await call("POST", `${base(OWN)}/hide-unasked`, {}, { "x-who": "agent" })).status, 403);
  await call("POST", `${base(OWN)}/hide-unasked`);
  assert.deepEqual(await shown(), []);
});

test("a summary saved without a date gets one once: its last action in the log, else the first reading", async (t) => {
  const { allow, press, call, manager, store, clock } = await setup(t);
  const shown = async () => (await call("GET", "/api/screen-control")).body.computer.unasked;
  const settled = async () => { while (manager.dating.size) await new Promise((resolve) => { setTimeout(resolve, 5); }); };
  await allow();
  await press("delete");
  await manager.release(OWN);
  const { atMs, ...undated } = store.get(OWN).screenUnasked;
  clock.aheadMs = HOUR_MS;
  await store.setHeld(OWN, "screenUnasked", undated);
  assert.ok((await shown())[0].atMs > 0, "never at the end of the thread, even on the first reading");
  await settled();
  assert.ok(Math.abs((await shown())[0].atMs - atMs) < 1000);

  await store.setHeld(CHILD, "screenUnasked", { count: 16, kinds: { "sign-in": 15, system: 1 } });
  const readAtMs = Date.now() + clock.aheadMs;
  const first = (await shown()).find((item) => item.sessionId === CHILD).atMs;
  await settled();
  clock.aheadMs = 2 * HOUR_MS;
  const later = (await shown()).find((item) => item.sessionId === CHILD).atMs;
  assert.ok(first - readAtMs < 1000 && later - readAtMs < 1000, "the next readings keep it");
});

test("steps asked over the API: refused outside a settings panel, answered at once in this mode", async (t) => {
  const { allow, asAgent, manager } = await setup(t);
  const asked = { kind: "system", summary: "Add an application", steps: ["click Add"] };
  assert.equal((await asAgent("POST", "/confirm", { ...asked, kind: "delete" })).status, 400);
  const refused = await asAgent("POST", "/confirm", asked);
  assert.equal(refused.status, 400);
  assert.equal(manager.get(OWN).confirmations.view(), null);
  await allow();
  assert.equal((await asAgent("POST", "/confirm", asked)).body.isWaived, true);
});

test("a restored machine starts without it; the banner keeps the mode whatever the agent's name", () => {
  const restored = JSON.parse(JSON.stringify(quietState("sessions.json", { [OWN]: { name: "Own", screenUnattended: { sessionId: OWN, untilMs: null } } })));
  assert.equal(restored[OWN].screenUnattended, undefined);
  assert.ok(bannerName("A".repeat(80), "unattended").length <= 60);
  assert.match(bannerName("A".repeat(80), "unattended"), /Full autonomy \(unsafe\)$/);
  assert.equal(bannerName("Own", "autonomous"), "Own");
});
