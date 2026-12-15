// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ALERT_TONES, collectAgentAlerts, createAlertMemory, pickAlertSound, setSoundKindEnabled, soundKindEnabled, soundMuted, setSoundMuted } from "../apps/web/src/agent-sounds.js";

const memoryStorage = () => { const data = new Map(); return { getItem: (key) => data.has(key) ? data.get(key) : null, setItem: (key, value) => data.set(key, String(value)) }; };
const session = (id, state) => ({ id, agentStatus: { state } });

test("done rises and waiting falls, so the two sounds are told apart by ear", () => {
  const pitches = (kind) => ALERT_TONES[kind].steps.map((step) => step.to || step.frequency);
  const done = pitches("done");
  assert.ok(done.at(-1) > done[0], "done ends higher than it starts");
  assert.ok(ALERT_TONES.waiting.steps.at(-1).frequency < ALERT_TONES.waiting.steps[0].frequency, "waiting ends lower than it starts");
  assert.notEqual(ALERT_TONES.waiting.wave, ALERT_TONES.done.wave);
  for (const kind of ["waiting", "done"]) assert.ok(Math.max(...ALERT_TONES[kind].steps.map((step) => step.at + step.duration)) < 1, `${kind} stays under a second`);
});

test("a poll with both kinds plays only the waiting sound but notifies both agents", () => {
  const memory = createAlertMemory();
  const result = pickAlertSound([{ sessionId: "a", kind: "done" }, { sessionId: "b", kind: "waiting" }], memory, 1000);
  assert.equal(result.kind, "waiting");
  assert.deepEqual(result.notify.map((alert) => alert.sessionId), ["a", "b"]);
});

test("a flickering waiting state does not chime twice for the same agent", () => {
  const memory = createAlertMemory();
  assert.equal(pickAlertSound([{ sessionId: "a", kind: "waiting" }], memory, 0).kind, "waiting");
  const again = pickAlertSound([{ sessionId: "a", kind: "waiting" }], memory, 6000);
  assert.equal(again.kind, null);
  assert.deepEqual(again.notify, []);
  assert.equal(pickAlertSound([{ sessionId: "a", kind: "waiting" }], memory, 20_000).kind, "waiting");
});

test("two agents a moment apart do not overlap chimes, but a question still follows a done chime", () => {
  const memory = createAlertMemory();
  assert.equal(pickAlertSound([{ sessionId: "a", kind: "done" }], memory, 0).kind, "done");
  const close = pickAlertSound([{ sessionId: "b", kind: "done" }], memory, 500);
  assert.equal(close.kind, null);
  assert.equal(close.notify.length, 1, "the second agent is still notified");
  assert.equal(pickAlertSound([{ sessionId: "c", kind: "waiting" }], memory, 900).kind, "waiting");
  assert.equal(pickAlertSound([{ sessionId: "d", kind: "done" }], memory, 3000).kind, "done");
});

test("a kind switched off is silent while the other still plays", () => {
  const memory = createAlertMemory();
  const enabled = (kind) => kind !== "done";
  const result = pickAlertSound([{ sessionId: "a", kind: "done" }], memory, 0, { enabled });
  assert.equal(result.kind, null);
  assert.equal(result.notify.length, 1);
  assert.equal(pickAlertSound([{ sessionId: "b", kind: "waiting" }], memory, 100, { enabled }).kind, "waiting");
});

test("per-kind preferences default on and live beside the global mute", () => {
  const storage = memoryStorage();
  assert.equal(soundKindEnabled("waiting", storage), true);
  setSoundKindEnabled("done", false, storage);
  assert.equal(soundKindEnabled("done", storage), false);
  assert.equal(soundKindEnabled("waiting", storage), true);
  assert.equal(soundMuted(storage), false);
  setSoundMuted(true, storage);
  assert.equal(soundMuted(storage), true);
  assert.equal(storage.getItem("noyau:sound"), "off");
});

test("collected alerts: waiting at once, done only after a settled idle, transient idle stays silent", () => {
  const states = new Map();
  assert.deepEqual(collectAgentAlerts([session("a", "working"), session("b", "working")], states, 0), []);
  assert.deepEqual(collectAgentAlerts([session("a", "available"), session("b", "waiting")], states, 1000).map((alert) => [alert.sessionId, alert.kind]), [["b", "waiting"]]);
  assert.deepEqual(collectAgentAlerts([session("a", "working"), session("b", "waiting")], states, 5000), []);
  assert.deepEqual(collectAgentAlerts([session("a", "available"), session("b", "waiting")], states, 6000), []);
  assert.deepEqual(collectAgentAlerts([session("a", "available"), session("b", "waiting")], states, 26_000).map((alert) => [alert.sessionId, alert.kind]), [["a", "done"]]);
});

test("the end of a scheduled cycle is silent, a question asked during it is not", () => {
  const during = (state) => ({ ...session("a", state), autonomous: { mission: true, paused: false, cycleRunning: true } });
  const run = (make, end) => {
    const states = new Map();
    let alerts = [];
    for (const [index, state] of ["available", "working", "working", end, end, end].entries()) alerts = alerts.concat(collectAgentAlerts([make(state)], states, index * 60_000));
    return alerts.map((alert) => alert.kind);
  };
  assert.deepEqual(run((state) => session("a", state), "available"), ["done"]);
  assert.deepEqual(run(during, "available"), []);
  assert.deepEqual(run(during, "waiting"), ["waiting"]);
});
