// SPDX-License-Identifier: AGPL-3.0-only
// After the person had the screen, the agent goes on from what they left: it looks first, and is told what changed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { screenClient } from "../../../scripts/screen-client.mjs";
import { agentRouteAllowed } from "../agent-route-policy.js";
import { ComputerBrowser } from "../computer-tab.js";
import { missionBrowserRoutes } from "../routes/mission-browser.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";

const AGENT = "noyau-agent-one";
const LOOK_FIRST = /The person had the screen since your last look/;
const CLICK = { type: "click", x: 10, y: 10 };

function fakeDriver() {
  const driver = {
    calls: [], title: "Basket", shade: 0,
    page: { title: "Basket", url: "https://shop.example/basket", text: "Basket", controls: [{ tag: "input", type: "text", label: "Email", x: 100, y: 200, width: 200, height: 24 }, { tag: "button", type: "", label: "Continue", x: 100, y: 300, width: 100, height: 30 }] },
    open: async () => {}, size: async () => ({ widthPx: 1280, heightPx: 800 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }),
    releaseAll: async () => {}, close: () => {}, isPasswordFocused: async () => false, move: async () => {}, focusWindow: async () => true,
    capture: async (area) => { driver.shade = 200 - driver.shade; const widthPx = area?.width || 64; const heightPx = area?.height || 36; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4, driver.shade) }; },
    button: async (_name, isDown) => { if (isDown) driver.calls.push("click"); },
    press: async (key) => { driver.calls.push(`press ${key}`); },
    type: async (text, check) => { for (const char of text) { await check?.(); driver.calls.push(char); await driver.onChar?.(char); } },
    windows: async () => [{ id: 1, title: driver.title, app: "firefox", x: 0, y: 0, width: 1280, height: 800, isActive: true }],
    readPage: async () => driver.page, readValueAt: async () => "",
  };
  return driver;
}

async function setup(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "screen-resume-"));
  const driver = fakeDriver();
  const clock = { nowMs: 1_000_000, isFrozen: false };
  const opened = [];
  const screenControl = new ScreenControl({
    dataDir, presenceCheckMs: 0, now: () => (clock.isFrozen ? clock.nowMs : Date.now()), isEnabled: () => true, getMode: () => "autonomous", isMasterOn: () => true, canRequest: () => true,
    openPage: async (_id, url) => { opened.push(url); return new URL(url).origin; }, pick: () => ({ driver, reason: null }),
  });
  t.after(async () => { await screenControl.closeAll(); await fs.rm(dataDir, { recursive: true, force: true }); });
  const session = await screenControl.acquire(AGENT);
  const handOver = (note) => { session.setController("user"); session.setController("agent", { note }); session.graceUntilMs = 0; };
  return { driver, screenControl, session, opened, clock, handOver, act: (action) => session.act("agent", action) };
}

test("nothing is clicked, typed, pressed or opened again before the agent has looked at what the person left", async (t) => {
  const { driver, session, opened, handOver, act } = await setup(t);
  await act(CLICK);
  handOver();
  driver.calls.length = 0;
  for (const action of [CLICK, { type: "type", text: "a" }, { type: "press", key: "Tab" }, { type: "scroll", deltaY: 100 }, { type: "open", url: "https://shop.example/" }]) await assert.rejects(act(action), LOOK_FIRST, action.type);
  await assert.rejects(session.fillSecretAt(null, "hunter2"), LOOK_FIRST);
  assert.deepEqual([driver.calls, opened], [[], []]);
  await session.screenshot();
  await act(CLICK);
  assert.deepEqual(driver.calls, ["click"]);
});

test("any look is enough, even one that fails: the agent is never stuck", async (t) => {
  const { driver, session, handOver, act } = await setup(t);
  for (const look of [() => act({ type: "windows" }), () => act({ type: "read" }), async () => { const { capture } = driver; driver.capture = async () => { throw new Error("no picture"); }; await assert.rejects(session.screenshot()); driver.capture = capture; }]) {
    handOver();
    await assert.rejects(act(CLICK), LOOK_FIRST);
    await look();
    await act(CLICK);
  }
});

test("the first look says what the person left and wrote, once", async (t) => {
  const { driver, handOver, act } = await setup(t);
  await act(CLICK);
  driver.title = "Payment done";
  handOver("I paid, send the receipt");
  const { handBack } = await act({ type: "windows" });
  assert.deepEqual([handBack.from, handBack.to, handBack.personNote], [{ title: "Basket" }, { title: "Payment done" }, "I paid, send the receipt"]);
  assert.match(handBack.note, /do not start over/);
  assert.equal((await act({ type: "windows" })).handBack, undefined);
});

test("taken and given back twice before a look: the first state and the last note stay", async (t) => {
  const { driver, handOver, act } = await setup(t);
  await act(CLICK);
  driver.title = "Address";
  handOver("Address filled");
  driver.title = "Payment";
  handOver();
  const { handBack } = await act({ type: "read" });
  assert.deepEqual([handBack.from.title, handBack.to.title, handBack.personNote], ["Basket", "Payment", "Address filled"]);
});

test("the title of a window agents may not see is not told", async (t) => {
  const { driver, handOver, act } = await setup(t);
  await act(CLICK);
  driver.title = "KeePassXC - Passwords.kdbx";
  handOver();
  assert.equal((await act({ type: "windows" })).handBack.to, undefined);
});

test("the action that was cut is named, with whether it had started", async (t) => {
  const { driver, session, act } = await setup(t);
  driver.onChar = async (char) => { if (char === "b") session.setController("user"); };
  await assert.rejects(act({ type: "type", text: "abcd" }), /taken over/);
  session.setController("agent");
  session.graceUntilMs = 0;
  assert.match((await act({ type: "windows" })).handBack.interrupted, /^"type abcd" was cut .* half done/);

  driver.onChar = null;
  const { isLocked } = driver;
  driver.isLocked = async () => { session.setController("user"); return false; };
  await assert.rejects(act({ type: "press", key: "Enter" }), /taken over/);
  driver.isLocked = isLocked;
  session.setController("agent");
  session.graceUntilMs = 0;
  assert.match((await act({ type: "windows" })).handBack.interrupted, /^"press Enter" was not done/);
  assert.equal(driver.calls.includes("press Enter"), false);
});

test("the screen closed for lack of activity after the hand-back: the next one still tells it, for half an hour", async (t) => {
  for (const [waitMs, isTold] of [[5 * 60_000, true], [40 * 60_000, false]]) {
    const { driver, screenControl, handOver, clock, act } = await setup(t);
    clock.nowMs = Date.now();
    clock.isFrozen = true;
    await act(CLICK);
    driver.title = "Payment";
    handOver("Card typed");
    clock.nowMs += 3 * 60_000;
    screenControl.sweep();
    assert.equal(screenControl.get(AGENT), null);
    clock.nowMs += waitMs;
    const next = await screenControl.acquire(AGENT);
    if (isTold) await assert.rejects(next.act("agent", CLICK), LOOK_FIRST);
    assert.equal((await next.act("agent", { type: "windows" })).handBack?.personNote, isTold ? "Card typed" : undefined);
  }
});

test("in the browser: finding a control does not use up what the agent must be told, and its first page is not reopened", async (t) => {
  const { driver, screenControl, opened, handOver } = await setup(t);
  const browser = new ComputerBrowser({ screenControl });
  const open = () => browser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/basket" } });
  await open();
  const tab = browser.get(AGENT);
  await tab.read();
  driver.page = { ...driver.page, url: "https://shop.example/payment", title: "Payment" };
  handOver("Address filled");
  await assert.rejects(open(), LOOK_FIRST);
  await assert.rejects(tab.act("agent", { type: "click", selector: "Continue" }), LOOK_FIRST);
  assert.equal(opened.length, 1);
  await tab.act("agent", { type: "wait-text", text: "Basket" });
  await assert.rejects(tab.act("agent", { type: "click", selector: "Continue" }), LOOK_FIRST);
  const { handBack } = await tab.read();
  assert.deepEqual([handBack.changed, handBack.from.url, handBack.to.url, handBack.personNote], [true, "https://shop.example/basket", "https://shop.example/payment", "Address filled"]);
  await tab.act("agent", { type: "click", selector: "Continue" });
});

test("over the API: a screenshot carries what was left, and giving back from either panel tells the agent", async (t) => {
  const { driver, screenControl, act } = await setup(t);
  const computerBrowser = new ComputerBrowser({ screenControl });
  await computerBrowser.route({ sessionId: AGENT, profileId: "owner", body: { url: "https://shop.example/basket" } });
  await act(CLICK);
  const told = [];
  const store = new Map([[AGENT, { name: "One", profileId: "owner" }]]);
  const app = express().use(express.json()).use((request, _response, next) => { request.profile = { id: "owner" }; if (request.headers["x-agent"]) request.agentSessionId = AGENT; next(); });
  app.use(screenControlRoutes({ screenControl, store, projects: new Map(), primaryProfileId: "owner", sessionVisible: () => true, setEnabled: async () => {}, setProjectEnabled: async () => {}, tellAgent: () => told.push("screen") }));
  app.use(missionBrowserRoutes({ missionBrowsers: { get: () => null }, computerBrowser: { get: (id) => computerBrowser.get(id) }, primaryProfileId: "owner", profileUploadDir: () => "", sessionVisible: () => true, store, tellAgent: () => told.push("browser") }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/sessions/${AGENT}`;
  const control = (panel, controller, note) => fetch(`${base}/${panel}/control`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ controller, note }) });
  // The agent's real client; cut names a path whose answer is lost on the way.
  let cut = "";
  const asAgent = async (url, { headers, ...options } = {}) => {
    assert.ok(agentRouteAllowed(options.method || "GET", new URL(url).pathname), url);
    const response = await fetch(url, { ...options, headers: { ...headers, "x-agent": "1" } });
    if (cut && url.endsWith(cut)) throw new TypeError("fetch failed");
    return response;
  };
  const client = screenClient({ NOYAU_AGENT_TOKEN: "nya_test", NOYAU_SESSION_ID: AGENT, NOYAU_API_URL: new URL(base).origin }, asAgent);
  for (const panel of ["screen", "browser"]) {
    driver.title = `Left in ${panel} – é`;
    assert.equal((await control(panel, "user")).status, 200);
    assert.equal((await control(panel, "agent", "Fait")).status, 200);
    const { handBack } = await client.screenshot();
    assert.deepEqual([handBack.to.title, handBack.personNote], [driver.title, "Fait"]);
  }
  assert.deepEqual(told, ["screen", "browser"]);
  assert.equal((await client.screenshot()).handBack, undefined, "said once");

  // The longest note, in a script where each character takes nine once encoded for a header.
  const note = "\u660e".repeat(2000);
  await control("screen", "user");
  await control("screen", "agent", note);
  const { data, handBack } = await client.screenshot();
  assert.ok(data.length > 0);
  assert.equal(handBack.personNote, note);
  assert.equal((await client.screenshot()).handBack, undefined);

  // A look that fails, or a summary that does not come, leaves it for the next look.
  await control("screen", "user");
  await control("screen", "agent", "Still here");
  cut = "/screenshot";
  await assert.rejects(client.screenshot(), /fetch failed/);
  cut = "/hand-back";
  assert.match((await client.screenshot()).handBack.note, /could not be read/);
  cut = "";
  const again = await client.screenshot();
  assert.equal(again.handBack?.personNote, "Still here");
});

test("the computer's own screen says who controls it, only while the agent does", async (t) => {
  const { driver, screenControl, session, handOver } = await setup(t);
  const shown = [];
  driver.banner = (info) => { shown.push(info?.name ?? null); };
  screenControl.nameOf = () => "Ada";
  session.showBanner(screenControl.nameOf(AGENT));
  handOver("");
  await screenControl.close(AGENT);
  assert.deepEqual(shown, ["Ada", null, "Ada", null]);
});
