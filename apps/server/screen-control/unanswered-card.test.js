// SPDX-License-Identifier: AGPL-3.0-only
// A card or an ask nobody answers for five minutes does not keep the screen from another agent that asks for it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { screenControlRoutes } from "../routes/screen-control.js";
import { ScreenControl } from "./manager.js";

const A = "noyau-agent-a";
const B = "noyau-agent-b";
const MINUTE_MS = 60_000;
const WAIT = { type: "wait", seconds: 0 };
const PRESS = { type: "press", key: "Enter" };
const BUSY = /Another agent has the screen/;
const ASK = "Type the code sent to your phone";

async function serve(t, { modes = { [B]: "autonomous" }, hearsPerson = true } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "unanswered-card-"));
  const clock = { ms: 0 };
  const inputs = [];
  const pressed = [];
  const newDriver = () => ({
    hearsPerson, open: async (listener) => { inputs.push(listener); }, close: () => {}, keepAwake: () => {}, releaseAll: async () => {},
    size: async () => ({ widthPx: 100, heightPx: 100 }), isLocked: async () => false, pointer: async () => ({ x: 1, y: 1 }), isPasswordFocused: async () => false,
    move: async () => {}, button: async () => {}, press: async (key) => { pressed.push(key); }, windows: async () => [],
    capture: async (area) => { const widthPx = area?.width || 100; const heightPx = area?.height || 100; return { widthPx, heightPx, data: Buffer.alloc(widthPx * heightPx * 4) }; },
  });
  const manager = new ScreenControl({
    dataDir, presenceCheckMs: 0, now: () => Date.now() + clock.ms, isEnabled: () => true, getMode: (id) => modes[id] || "supervised", saveMode: (id, mode) => { modes[id] = mode; },
    pick: () => ({ reason: null, driver: newDriver() }),
  });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.agentSessionId = request.headers["x-agent"] || undefined; request.profile = { id: "owner" }; next(); });
  app.use(screenControlRoutes({ screenControl: manager, store: { get: (id) => ({ name: id }) }, projects: { get: () => null }, primaryProfileId: "owner", sessionVisible: () => true, setEnabled: async () => {}, setProjectEnabled: async () => {} }));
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
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/sessions/${url}`, { method, headers: { "Content-Type": "application/json", ...(agent ? { "x-agent": agent } : {}) }, body: body && JSON.stringify(body) });
    return { status: response.status, body: /json/.test(response.headers.get("content-type") || "") ? await response.json() : null };
  };
  const api = {
    manager, clock, pressed, inputs,
    act: (id, body = WAIT) => send("POST", `${id}/screen/action`, { agent: id, body }),
    look: (id) => send("GET", `${id}/screen/screenshot`, { agent: id }),
    confirm: async (id, kind = "pay") => (await send("POST", `${id}/screen/confirm`, { agent: id, body: { kind, summary: "Pay 12 euros" } })).body,
    ask: async (id) => (await send("POST", `${id}/screen/ask`, { agent: id, body: { reason: ASK } })).body,
    outcome: async (id, card, what = "confirm") => (await send("GET", `${id}/screen/${what}/${card.id}?waitMs=1`, { agent: id })).body,
    answer: (id, card, approved = true) => send("POST", `${id}/screen/confirm/${card.id}/answer`, { body: { approved } }),
    control: (id, controller) => send("POST", `${id}/screen/control`, { body: { controller } }),
    done: (id) => send("DELETE", `${id}/screen`, { agent: id }),
  };
  // A at work under an approved plan.
  api.work = async (id = A) => {
    if ((modes[id] || "supervised") === "supervised") await api.answer(id, await api.confirm(id, "plan"));
    assert.equal((await api.act(id)).status, 200);
  };
  return api;
}

for (const kind of ["pay", "delete", "publish", "sign-in", "system"]) {
  test(`${kind}: kept for five minutes, then ended for the agent that asks for the screen, the plan kept`, async (t) => {
    const { manager, clock, act, look, confirm, outcome, answer, done, work, pressed } = await serve(t);
    await work();
    const card = await confirm(A, kind);
    clock.ms += 5 * MINUTE_MS - 2000;
    assert.match((await act(B)).body.error, BUSY);
    assert.equal((await outcome(A, card)).status, "pending");
    clock.ms += 2000;
    assert.equal((await act(B)).status, 200);

    const ended = await outcome(A, card);
    assert.equal(ended.status, "unanswered");
    assert.match(ended.message, /No answer after 5 minutes: another agent took the screen.*new screenshot.*ask again.*plan stays approved/s);
    assert.equal(manager.waitingPlans().length, 0, "no card is left on show");
    assert.equal(manager.cardsOf(A).planApproved, true);
    assert.match((await act(A)).body.error, /plan stays approved for \d+ more minutes/);

    // The race: the person answers the card that has just ended.
    const late = await answer(A, card);
    assert.equal(late.status, 409);
    assert.match(late.body.error, /ended.*Nothing was approved/s);

    await done(B);
    const unseen = await act(A, PRESS);
    assert.equal(unseen.status, 409);
    assert.match(unseen.body.error, /Another agent had the screen.*screenshot/s);
    assert.equal((await look(A)).status, 200);
    const refused = await act(A, { ...PRESS, intent: kind });
    assert.equal(refused.status, 403, "the late answer unlocks nothing");
    assert.deepEqual(pressed, []);
    const again = await confirm(A, kind);
    assert.notEqual(again.id, card.id);
    assert.equal((await answer(A, again)).status, 200);
  });
}

test("nothing ends while no other agent asks, however long it waits", async (t) => {
  const { manager, clock, confirm, outcome, work } = await serve(t);
  await work();
  const card = await confirm(A);
  for (let round = 0; round < 6; round += 1) { clock.ms += 20 * MINUTE_MS; assert.equal((await outcome(A, card)).status, "pending"); manager.sweep(); }
  assert.equal((await outcome(A, card)).status, "pending");
  assert.ok(manager.get(A));
});

test("an ask ends the same way, and giving the screen back afterwards says so", async (t) => {
  const { manager, clock, act, ask, outcome, control, work, look, done } = await serve(t);
  await work();
  await look(A);
  const asked = await ask(A);
  clock.ms += 5 * MINUTE_MS - 2000;
  assert.match((await act(B)).body.error, BUSY);
  clock.ms += 2000;
  const pending = manager.get(A).waitForAsk(asked.id, 5000);
  assert.equal((await act(B)).status, 200);
  assert.equal((await pending).status, "unanswered", "an agent already waiting hears it at once");
  assert.equal((await outcome(A, asked, "ask")).status, "unanswered");
  const late = await control(A, "agent");
  assert.equal(late.status, 409);
  assert.match(late.body.error, /ended/);
  assert.equal(manager.get(B).controller, "agent");
  await done(B);
  assert.match((await act(A, PRESS)).body.error, /Another agent had the screen/);
  assert.equal((await outcome(A, asked, "ask")).status, "unanswered", "still told once the agent has the screen again");
});

test("never ended while the person has the control or has just used the mouse, nor when the system cannot hear them", async (t) => {
  const taken = await serve(t);
  await taken.work();
  await taken.look(A);
  await taken.ask(A);
  await taken.control(A, "user");
  taken.clock.ms += 20 * MINUTE_MS;
  assert.match((await taken.act(B)).body.error, BUSY, "taken on purpose");

  const active = await serve(t);
  await active.work();
  await active.look(A);
  const asked = await active.ask(A);
  active.clock.ms += 10 * MINUTE_MS;
  active.inputs[0]("motion");
  active.clock.ms += 4 * MINUTE_MS;
  assert.match((await active.act(B)).body.error, BUSY, "doing what was asked");
  active.clock.ms += MINUTE_MS;
  assert.equal((await active.act(B)).status, 200);
  assert.equal((await active.outcome(A, asked, "ask")).status, "unanswered");

  const remote = await serve(t);
  await remote.work();
  await remote.look(A);
  await remote.ask(A);
  remote.clock.ms += 10 * MINUTE_MS;
  await remote.manager.get(A).act("user", { type: "move", x: 5, y: 5 });
  assert.match((await remote.act(B)).body.error, BUSY, "doing it from the live view");

  const deaf = await serve(t, { hearsPerson: null });
  await deaf.work();
  const card = await deaf.confirm(A);
  deaf.clock.ms += 60 * MINUTE_MS;
  assert.match((await deaf.act(B)).body.error, BUSY);
  assert.equal((await deaf.outcome(A, card)).status, "pending");
});

test("an approval given in time and not used yet keeps the screen", async (t) => {
  const { clock, act, confirm, answer, work, look, pressed } = await serve(t);
  await work();
  await look(A);
  const card = await confirm(A);
  clock.ms += 5 * MINUTE_MS - 2000;
  assert.equal((await answer(A, card)).status, 200);
  clock.ms += 4000;
  assert.match((await act(B)).body.error, BUSY);
  assert.equal((await act(A, { ...PRESS, intent: "pay" })).status, 200);
  assert.deepEqual(pressed, ["Enter"]);
});

test("an approval of another kind, not used before the card ended, does not survive it", async (t) => {
  const { clock, act, look, confirm, answer, done, work, pressed } = await serve(t);
  await work();
  const pay = await confirm(A, "pay");
  clock.ms += 5 * MINUTE_MS;
  // Approved later than the card below was shown, so still valid when that one ends.
  await answer(A, pay);
  await confirm(A, "publish");
  clock.ms += 5 * MINUTE_MS;
  assert.equal((await act(B)).status, 200);
  await done(B);
  await look(A);
  clock.ms -= MINUTE_MS;
  assert.equal((await act(A, { ...PRESS, intent: "pay" })).status, 403);
  assert.deepEqual(pressed, []);
});

test("nothing ends for an agent that would not get the screen, nor for one without a plan to act", async (t) => {
  const chrome = await serve(t);
  await chrome.work();
  const card = await chrome.confirm(A);
  chrome.clock.ms += 6 * MINUTE_MS;
  chrome.manager.chromeHolder = () => "noyau-agent-c";
  assert.equal((await chrome.act(B)).status, 409);
  assert.equal((await chrome.outcome(A, card)).status, "pending");

  const unplanned = await serve(t, { modes: {} });
  await unplanned.work();
  const kept = await unplanned.confirm(A);
  unplanned.clock.ms += 6 * MINUTE_MS;
  assert.match((await unplanned.act(B, PRESS)).body.error, /show your plan first/);
  assert.equal((await unplanned.outcome(A, kept)).status, "pending");
});

test("Stop and done after the card ended leave nothing behind", async (t) => {
  for (const end of ["stop", "done"]) {
    const { manager, clock, act, confirm, answer, done, work } = await serve(t);
    await work();
    const card = await confirm(A);
    clock.ms += 5 * MINUTE_MS;
    await act(B);
    await (end === "stop" ? manager.stop(A) : done(A));
    assert.equal(manager.cardsOf(A), null);
    assert.equal((await answer(A, card)).status, 404);
    assert.ok(manager.get(B), "the agent at work goes on");
  }
});

test("an autonomous agent is told the same, without a word about a plan", async (t) => {
  const { clock, act, confirm, outcome, work } = await serve(t, { modes: { [A]: "autonomous", [B]: "autonomous" } });
  await work();
  const card = await confirm(A);
  clock.ms += 5 * MINUTE_MS;
  assert.equal((await act(B)).status, 200);
  const ended = await outcome(A, card);
  assert.equal(ended.status, "unanswered");
  assert.doesNotMatch(ended.message, /plan/);
});

test("the plan of an agent that lost the screen this way ends one hour later", async (t) => {
  const { clock, act, confirm, work } = await serve(t);
  await work();
  clock.ms += 70 * MINUTE_MS;
  await confirm(A);
  clock.ms += 5 * MINUTE_MS;
  await act(B);
  for (let minutes = 0; minutes < 50; minutes += 10) { clock.ms += 10 * MINUTE_MS; await act(B); assert.match((await act(A)).body.error, /plan stays approved/); }
  clock.ms += 10 * MINUTE_MS + 1000;
  await act(B);
  assert.match((await act(A, PRESS)).body.error, /approval of your plan has ended/);
});
