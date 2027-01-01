// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createVoiceBroadcast } from "./voice-broadcast.js";
import { createVoiceHolder } from "./voice-holder.js";
import { VoiceService } from "./voice-service.js";

const OFF = { enabled: false, listening: false, dictation: null, source: null };

// Two windows of the same person (desktop and laptop), plus one of another account, each with its event stream open.
function setup({ goneGraceMs } = {}) {
  let state = { ...OFF };
  const dropped = [];
  const heard = { desktop: [], laptop: [], other: [] };
  const events = createVoiceBroadcast({ audience: () => holder.audience(), speaker: () => holder.clientId(), log: { log() {}, warn() {} } });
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

// The real service behind the holder: its agent list answers late, as on a busy machine.
function serviceFor({ holder, events, set }) {
  const send = async (action) => { events.broadcast({ type: "action", action }); };
  const service = new VoiceService({
    root: "/tmp", dataDir: "/tmp", keepAudience: () => holder.keepAudience(), onAction: send, onDictation: send,
    listAgents: () => new Promise((resolve) => { setTimeout(() => resolve([]), 20); }),
  });
  service.dictation = "agent-a";
  set(DICTATING);
  return service;
}
const actionsOf = (frames) => frames.filter((event) => event.type === "action").map((event) => event.action);
const said = (text) => `${JSON.stringify({ type: "final", text })}\n`;

test("a sentence still being handled when the microphone stops is written in its own window only", async () => {
  const parts = setup();
  parts.holder.claim("alex", "desktop");
  const service = serviceFor(parts);
  service.consume(said("derniere phrase avant le stop"));
  parts.set({});
  await service.queue;
  assert.deepEqual(actionsOf(parts.heard.desktop).map((action) => action.text), ["derniere phrase avant le stop"]);
  assert.deepEqual(actionsOf(parts.heard.laptop), []);
});
