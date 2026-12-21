// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { REPLAY_MS, createVoiceBroadcast } from "./voice-broadcast.js";

const silent = { log() {}, warn() {} };
const action = (name) => ({ type: "action", action: { action: name } });
const stream = (frames) => ({ write: (frame) => { frames.push(frame); } });

function setup() {
  let clock = 1_000_000;
  const clients = new Map();
  const voice = createVoiceBroadcast({ audience: () => ({ profileId: "p1", clientId: null }), sseClients: clients, log: silent, now: () => clock });
  const subscribe = (profileId, clientId = "c1") => {
    const frames = [];
    const response = stream(frames);
    const listener = { profileId, clientId };
    clients.set(response, listener);
    voice.replay(listener, (text) => response.write(`data: ${text}\n\n`));
    return frames;
  };
  return { voice, subscribe, advance: (ms) => { clock += ms; } };
}

test("an action sent before any stream subscribed is delivered once, to the first stream that subscribes", () => {
  const { voice, subscribe } = setup();
  voice.broadcast(action("view"));
  const first = subscribe("p1", "tab-a");
  assert.equal(first.length, 1);
  assert.match(first[0], /"action":"view"/);
  // Nothing is replayed twice: a second tab of the same account gets nothing.
  assert.deepEqual(subscribe("p1", "tab-b"), []);
});

test("an action a screen already received live is never replayed", () => {
  const { voice, subscribe } = setup();
  const live = subscribe("p1", "tab-a");
  voice.broadcast(action("view"));
  assert.equal(live.length, 1);
  assert.deepEqual(subscribe("p1", "tab-b"), []);
});

test("an old action, another account's action and a state or partial event are not replayed", () => {
  const { voice, subscribe, advance } = setup();
  voice.broadcast(action("old"));
  advance(REPLAY_MS + 1);
  voice.broadcast({ type: "partial", partial: { text: "bon" } });
  voice.broadcast({ type: "state", state: {} });
  voice.broadcast(action("fresh"), { profileId: "p1", clientId: null });
  assert.deepEqual(subscribe("p2"), []);
  const frames = subscribe("p1");
  assert.equal(frames.length, 1);
  assert.match(frames[0], /"fresh"/);
});

test("a stream is replayed what was addressed to its own client only, in order", () => {
  const { voice, subscribe } = setup();
  voice.broadcast(action("for-a"), { profileId: "p1", clientId: "tab-a" });
  voice.broadcast(action("for-all"), { profileId: "p1", clientId: null });
  assert.deepEqual(subscribe("p1", "tab-b").map((frame) => JSON.parse(frame.slice(6)).action.action), ["for-all"]);
  assert.deepEqual(subscribe("p1", "tab-a").map((frame) => JSON.parse(frame.slice(6)).action.action), ["for-a"]);
});

test("the replay keeps at most 50 actions", () => {
  const { voice, subscribe } = setup();
  for (let index = 0; index < 60; index += 1) voice.broadcast(action(`a${index}`));
  const frames = subscribe("p1");
  assert.equal(frames.length, 50);
  assert.match(frames[0], /"a10"/);
});
