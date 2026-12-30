// SPDX-License-Identifier: AGPL-3.0-only
// Supervised: an agent without an approved plan neither takes the screen nor keeps it from the others.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { ComputerBrowser } from "../computer-tab.js";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";
import { STALE_TARGET } from "./steady.js";

const A = "noyau-agent-a";
const B = "noyau-agent-b";
const PRESS = { type: "press", key: "Enter" };
const MINUTE_MS = 60_000;

async function serve(t, { modes = {} } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "plan-first-"));
  const clock = { ms: 0 };
  const screen = { opened: 0, open: 0, isAwake: false, pressed: [], shade: 0 };
  const entries = { [A]: { name: "A" }, [B]: { name: "B" } };
  const newDriver = () => ({
    open: async () => { screen.opened += 1; screen.open += 1; }, close: () => { screen.open -= 1; }, keepAwake: (isOn) => { screen.isAwake = isOn; },
    size: async () => ({ widthPx: 100, heightPx: 100 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), releaseAll: async () => {}, isPasswordFocused: async () => false,
    move: async () => {}, button: async (name) => { screen.pressed.push(name); },
    capture: async (area) => { const widthPx = area?.width || 100; const heightPx = area?.height || 100; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4, screen.shade) }; }, windows: async () => [], press: async (key) => { screen.pressed.push(key); },
  });
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, now: () => Date.now() + clock.ms, isEnabled: () => true, getMode: (id) => modes[id] || "supervised", saveMode: (id, mode) => { modes[id] = mode; },
    pick: () => ({ reason: null, driver: newDriver() }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.agentSessionId = request.headers["x-agent"] || undefined; request.profile = { id: "owner" }; next(); });
  app.use(screenControlRoutes({ screenControl: manager, store: { get: (id) => entries[id] || null }, projects: { get: () => null }, primaryProfileId: "owner", sessionVisible: () => true, setEnabled: async () => {}, setProjectEnabled: async () => {} }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(async () => {
    await manager.closeAll();
    clearInterval(manager.sweeper);
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const send = async (method, url, { agent, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json", ...(agent ? { "x-agent": agent } : {}) }, body: body && JSON.stringify(body) });
    const isJson = /json/.test(response.headers.get("content-type") || "");
    return { status: response.status, body: isJson ? await response.json() : null };
  };
  const base = (id) => `/api/sessions/${id}/screen`;
  return {
    manager, screen, clock, modes,
    act: (id, body = PRESS) => send("POST", `${base(id)}/action`, { agent: id, body }),
    look: (id) => send("GET", `${base(id)}/screenshot`, { agent: id }),
    plan: async (id) => (await send("POST", `${base(id)}/confirm`, { agent: id, body: { kind: "plan", summary: "1. Press Enter" } })).body,
    pay: async (id) => (await send("POST", `${base(id)}/confirm`, { agent: id, body: { kind: "pay", summary: "Pay 12 euros" } })).body,
    waitFor: async (id, card) => (await send("GET", `${base(id)}/confirm/${card.id}?waitMs=1`, { agent: id })),
    answer: (id, card, approved) => send("POST", `${base(id)}/confirm/${card.id}/answer`, { body: { approved } }),
    done: (id) => send("DELETE", base(id), { agent: id }),
    status: async (id) => (await send("GET", base(id), { agent: id })).body,
    banner: async () => (await send("GET", "/api/screen-control")).body,
  };
}

const NO_PLAN = /Supervised mode: show your plan first/;

test("an action refused for lack of a plan opens no screen, on either way in, and the next agent has it at once", async (t) => {
  const { manager, screen, act, banner, modes } = await serve(t, { modes: { [B]: "autonomous" } });
  for (const body of [PRESS, { type: "click", x: 5, y: 5 }, { type: "click", label: "Save" }, { type: "open-app", name: "Notes" }]) {
    const refused = await act(A, body);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, NO_PLAN);
  }
  const browser = new ComputerBrowser({ screenControl: manager });
  await assert.rejects(browser.route({ sessionId: A, profileId: "owner", body: { url: "https://shop.example/" } }), NO_PLAN);
  await assert.rejects(browser.get(A).typeSecret("agent", null, "vault-value"), NO_PLAN);
  assert.equal(screen.opened, 0);
  assert.equal((await banner()).active, null);
  assert.equal(manager.busyWith(B), null);
  assert.equal((await act(B)).status, 200);
  assert.equal(modes[B], "autonomous");
});

test("an agent that only looked gives way at once, is not kept by its refused actions, and lets the display sleep", async (t) => {
  const { manager, screen, clock, act, look } = await serve(t, { modes: { [B]: "autonomous" } });
  assert.equal((await look(A)).status, 200, "looking needs no plan");
  assert.equal(screen.isAwake, false);
  for (let round = 0; round < 5; round += 1) {
    clock.ms += MINUTE_MS / 2;
    assert.match((await act(A)).body.error, NO_PLAN);
  }
  manager.sweep();
  assert.equal(manager.get(A), null, "a refused action is no activity");

  await look(A);
  assert.equal(manager.busyWith(B), null);
  assert.equal((await act(B)).status, 200);
  assert.equal(manager.get(A), null);
  assert.equal(screen.open, 1, "one agent on the screen");
  assert.equal(screen.isAwake, true);
  assert.match((await look(A)).body.error, /Another agent has the screen/);
});

test("a plan waiting for its answer leaves the screen; approved, it is used once the screen is free", async (t) => {
  const { manager, screen, clock, act, look, plan, waitFor, answer, done, status, banner } = await serve(t, { modes: { [B]: "autonomous" } });
  await look(A);
  const card = await plan(A);
  assert.equal(screen.open, 0);
  assert.deepEqual((await banner()).plans.map(({ sessionId, name, confirm }) => [sessionId, name, confirm.id]), [[A, "A", card.id]]);
  assert.equal((await act(B)).status, 200);
  assert.equal((await banner()).active.sessionId, B);
  assert.equal((await banner()).plans.length, 1, "the card stays while another agent works");
  clock.ms += 10 * MINUTE_MS;
  assert.equal((await waitFor(A, card)).body.status, "pending");
  manager.sweep();
  assert.equal((await waitFor(A, card)).body.status, "pending", "no time limit while its agent waits");
  await act(B);

  assert.equal((await answer(A, card, true)).body.status, "approved");
  assert.equal((await waitFor(A, card)).body.status, "approved");
  assert.deepEqual((await banner()).plans, []);
  assert.equal((await status(A)).planApproved, true);
  assert.match((await act(A)).body.error, /Another agent has the screen.*plan stays approved for \d+ more minutes/s);
  await done(B);
  assert.equal((await act(A, { type: "wait", seconds: 0 })).status, 200);
  assert.equal(manager.get(A).planApproved, true);
  assert.equal(screen.isAwake, true);
  assert.match(manager.busyWith(B)?.sessionId, /agent-a/);
  assert.equal(screen.open, 1);
});

test("a declined plan, a Stop and done each end the wait without a screen", async (t) => {
  const { manager, screen, clock, act, plan, answer, done, waitFor } = await serve(t);
  const declined = await plan(A);
  await answer(A, declined, false);
  assert.equal((await waitFor(A, declined)).body.status, "declined");
  assert.match((await act(A)).body.error, NO_PLAN);
  clock.ms += 3 * MINUTE_MS;
  manager.sweep();
  assert.equal(manager.cardsOf(A), null);

  const withdrawn = await plan(A);
  await done(A);
  assert.equal((await answer(A, withdrawn, true)).status, 404);

  const stopped = await plan(A);
  await manager.stop(A);
  assert.equal((await answer(A, stopped, true)).status, 404);
  assert.deepEqual(manager.waitingPlans(), []);
  assert.equal(screen.opened, 0);
});

test("a look while the plan waits keeps the card when another agent takes the screen", async (t) => {
  const { act, look, plan, answer, status } = await serve(t, { modes: { [B]: "autonomous" } });
  const card = await plan(A);
  assert.equal((await look(A)).status, 200);
  assert.equal((await act(B)).status, 200);
  assert.equal((await answer(A, card, true)).body.status, "approved");
  assert.equal((await status(A)).planApproved, true);
});

test("a new plan drops the approval of the one before, and an unused approval ends", async (t) => {
  const { manager, clock, act, plan, answer, status } = await serve(t);
  await answer(A, await plan(A), true);
  const next = await plan(A);
  assert.equal((await status(A)).planApproved, false);
  assert.match((await act(A)).body.error, NO_PLAN);
  await answer(A, next, true);
  clock.ms += 16 * MINUTE_MS;
  manager.sweep();
  assert.match((await act(A)).body.error, NO_PLAN);
});

test("taken back by the person, the screen stays theirs whatever plan is shown", async (t) => {
  const { manager, look, act, plan } = await serve(t);
  await look(A);
  manager.get(A).setController("user");
  assert.match((await act(A)).body.error, /taken over/);
  await plan(A);
  assert.equal(manager.get(A).controller, "user");
  assert.equal(manager.busyWith(B)?.sessionId, A);
});

test("a click from a picture taken before another agent changed the screen is refused, the plan approved or not", async (t) => {
  const { screen, act, look, plan, answer, done } = await serve(t, { modes: { [B]: "autonomous" } });
  await look(A);
  const card = await plan(A);
  await act(B);
  screen.shade = 200;
  await done(B);
  await answer(A, card, true);
  const pressed = screen.pressed.length;
  const refused = await act(A, { type: "click", x: 50, y: 50 });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, STALE_TARGET);
  assert.equal(screen.pressed.length, pressed);
});

test("however often it retries, an agent has one hour after the approval to get a busy screen, then shows a new plan", async (t) => {
  const { manager, screen, clock, act, look, plan, answer, done, status } = await serve(t, { modes: { [B]: "autonomous" } });
  await act(B);
  await answer(A, await plan(A), true);
  for (let minutes = 0; minutes < 50; minutes += 10) {
    clock.ms += 10 * MINUTE_MS;
    await act(B);
    assert.match((await act(A)).body.error, /plan stays approved for \d+ more minutes?, then you need a new one/);
    manager.sweep();
  }
  assert.match((await act(A)).body.error, / 10 more minutes/);
  clock.ms += 10 * MINUTE_MS + 1000;
  await act(B);
  const late = await act(A);
  assert.equal(late.status, 409);
  assert.match(late.body.error, /approval of your plan has ended.*show your plan first/s);
  await done(B);
  assert.match((await act(A)).body.error, /has ended/, "nor once the screen is free");
  assert.equal((await status(A)).planApproved, false);
  const opened = screen.opened;
  assert.equal((await look(A)).status, 200);
  assert.equal(screen.opened, opened + 1);
  assert.match((await act(A)).body.error, NO_PLAN, "a look does not bring it back");

  await answer(A, await plan(A), true);
  assert.equal((await act(A, { type: "wait", seconds: 0 })).status, 200);
  clock.ms += 90 * MINUTE_MS;
  assert.equal(manager.get(A).planApproved, true, "an agent already at work is not cut");
});

for (const workedMinutes of [5, 70]) {
  test(`an agent that loses the screen with a payment card open, after ${workedMinutes} minutes of work, keeps its plan one hour from then`, async (t) => {
    const { manager, clock, act, plan, pay, waitFor, answer, status } = await serve(t, { modes: { [B]: "autonomous" } });
    await answer(A, await plan(A), true);
    assert.equal((await act(A, { type: "wait", seconds: 0 })).status, 200);
    clock.ms += workedMinutes * MINUTE_MS;
    const card = await pay(A);
    assert.match((await act(B)).body.error, /Another agent has the screen/, "with an approved plan, a card does not give the screen away");
    // No agent can cause this today: whatever does later must not end the plan with it.
    await manager.leaveScreen(manager.get(A));
    assert.equal((await act(B)).status, 200);
    assert.equal(manager.get(A), null);
    manager.sweep();
    assert.equal((await status(A)).planApproved, true);
    assert.equal((await waitFor(A, card)).body.status, "pending");
    for (let minutes = 10; minutes < 60; minutes += 10) {
      clock.ms += 10 * MINUTE_MS;
      await act(B);
      assert.match((await act(A)).body.error, new RegExp(` for ${60 - minutes} more minutes`));
      manager.sweep();
    }
    clock.ms += 10 * MINUTE_MS + 1000;
    await act(B);
    assert.match((await act(A)).body.error, /approval of your plan has ended/);
    assert.equal((await status(A)).planApproved, false);
  });
}
