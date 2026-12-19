// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createVoiceBroadcast } from "./voice-broadcast.js";
import { createVoiceHolder } from "./voice-holder.js";

const OFF = { enabled: false, listening: false, dictation: null, source: null };

// Two windows of the same person (desktop and laptop), plus one of another account, each with its event stream open.
function setup({ goneGraceMs } = {}) {
  let state = { ...OFF };
  const dropped = [];
  const heard = { desktop: [], laptop: [], other: [] };
  const events = createVoiceBroadcast({ audience: () => holder.audience(), log: { log() {}, warn() {} } });
  const holder = createVoiceHolder({
    state: () => state, stop: () => (state = { ...OFF }), broadcast: events.broadcast,
    dropSockets: (...client) => dropped.push(client), hasListener: events.hasListener, goneGraceMs,
  });
  const streams = {};
  for (const name of ["desktop", "laptop", "other"]) {
    streams[name] = { write: (frame) => heard[name].push(JSON.parse(frame.slice("data: ".length))) };
    events.sseClients.set(streams[name], { profileId: name === "other" ? "sam" : "alex", clientId: name });
  }
  return { holder, events, heard, dropped, streams, set: (next) => { state = { ...OFF, ...next }; } };
}
const DICTATING = { enabled: true, listening: true, dictation: "agent-a", source: "browser" };

test("a dictation is heard and shown only in the window that started it", () => {
  const { holder, events, heard, set } = setup();
  holder.claim("alex", "desktop");
  set(DICTATING);
  events.broadcast({ type: "state", state: DICTATING });
  events.broadcast({ type: "partial", partial: { text: "corrige" } });
  events.broadcast({ type: "action", action: { action: "dictate", sessionId: "agent-a", text: "corrige le test" } });
  assert.deepEqual(heard.desktop.map((event) => event.type), ["state", "partial", "action"]);
  assert.deepEqual([heard.laptop, heard.other], [[], []]);
  assert.equal(holder.view("alex", "desktop").dictation, "agent-a");
  assert.deepEqual([holder.view("alex", "laptop").listening, holder.view("alex", "laptop").dictation], [false, null]);
  assert.equal(holder.view("sam", "other").busy, true);
});

test("dictating from a second window moves the voice there and turns the first one off", () => {
  const { holder, heard, dropped, set } = setup();
  holder.claim("alex", "desktop");
  set(DICTATING);
  holder.claim("alex", "desktop");
  assert.deepEqual(dropped, [], "the same window reconnecting keeps its dictation");
  holder.claim("alex", "laptop");
  assert.deepEqual(dropped, [["alex", "desktop"]]);
  assert.equal(heard.desktop.at(-1).state.listening, false);
  assert.deepEqual(heard.laptop, []);
  assert.equal(holder.isHolder("alex", "laptop"), true);
  set(DICTATING);
  assert.throws(() => holder.claim("sam", "other"), { statusCode: 409 });
});

test("hands-free commands on the host microphone stay visible on every window of the account", () => {
  const { holder, events, heard, set } = setup();
  holder.claim("alex", "desktop");
  set({ enabled: true, listening: true, source: "local" });
  events.broadcast({ type: "action", action: { action: "open-agent", id: "agent-a" } });
  assert.deepEqual([heard.desktop.length, heard.laptop.length, heard.other.length], [1, 1, 0]);
  assert.equal(holder.view("alex", "laptop").listening, true);
});

test("the host microphone stops dictating when its window is gone, not when it only reconnects", async () => {
  const { holder, events, streams, set } = setup({ goneGraceMs: 10 });
  holder.claim("alex", "desktop");
  set({ ...DICTATING, source: "local" });
  const wait = () => new Promise((resolve) => { setTimeout(resolve, 30); });
  holder.clientGone("alex", "desktop");
  await wait();
  assert.equal(holder.view("alex", "desktop").listening, true);
  events.sseClients.delete(streams.desktop);
  holder.clientGone("alex", "desktop");
  await wait();
  assert.equal(holder.view("alex", "desktop").listening, false);
});
