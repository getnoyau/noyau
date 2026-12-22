// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createVoiceBroadcast } from "./voice-broadcast.js";
import express from "express";
import { createVoiceHolder } from "./voice-holder.js";
import { VoiceService } from "./voice-service.js";
import { voiceRoutes } from "./routes/voice.js";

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

test("a sentence still being handled when another window takes the voice stays in the first window", async () => {
  const parts = setup();
  parts.holder.claim("alex", "desktop");
  const service = serviceFor(parts);
  service.consume(said("phrase de la premiere fenetre"));
  parts.holder.claim("alex", "laptop");
  await service.queue;
  assert.equal(actionsOf(parts.heard.desktop).length, 1);
  assert.deepEqual(actionsOf(parts.heard.laptop), []);
});

test("a card confirmed after the microphone stopped is run by its own window only", async () => {
  const parts = setup();
  parts.holder.claim("alex", "desktop");
  const service = serviceFor(parts);
  await service.emitIntent({ action: "propose", proposal: { kind: "create-task", values: { text: "Appeler Paul" } } }, "cree une tache");
  parts.set({});
  await service.answerPending({ answer: "confirm", index: -1 });
  assert.deepEqual(actionsOf(parts.heard.desktop).map((action) => action.action), ["confirm-request", "confirm-answer"]);
  assert.deepEqual(actionsOf(parts.heard.laptop), []);
});

test("a dictation request that arrives late never takes the voice back, nor shows another window's dictation", async (context) => {
  const { holder, events, set } = setup();
  let whileStarting = () => {};
  const started = [];
  const voiceService = {
    installedLanguages: async () => ["fr"],
    startDictation: async (sessionId) => { started.push(sessionId); await whileStarting(); set({ ...DICTATING, dictation: sessionId }); return { ...DICTATING, dictation: sessionId }; },
  };
  const app = express();
  app.use(express.json(), (request, _response, next) => { request.profile = { id: "alex" }; next(); });
  app.use(voiceRoutes({ voiceService, voiceHolder: holder, broadcastVoice: events.broadcast, voiceClients: new Map(), assertSessionWritable() {} }));
  const server = app.listen(0, "127.0.0.1");
  context.after(() => server.close());
  await new Promise((resolve) => { server.once("listening", resolve); });
  const dictate = async (client, microphone) => (await fetch(`http://127.0.0.1:${server.address().port}/api/voice/dictation`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "agent-a", client, microphone }) })).json();

  // Taken over while it was starting: the first window is told it is off.
  holder.claim("alex", "desktop");
  set(DICTATING);
  whileStarting = () => { holder.claim("alex", "laptop"); };
  const answer = await dictate("desktop", "browser");
  assert.deepEqual([answer.moved, answer.listening, answer.dictation], [true, false, null]);

  // Received after the takeover: refused, the second window keeps the voice.
  whileStarting = () => {};
  started.length = 0;
  assert.equal((await dictate("desktop", "browser")).moved, true);
  assert.deepEqual(started, []);
  assert.equal(holder.isHolder("alex", "laptop"), true);

  // A new click opens a new link first, which claims the voice again.
  holder.claim("alex", "desktop");
  const again = await dictate("desktop", "browser");
  assert.deepEqual([again.moved, again.listening], [undefined, true]);
});

test("a proposal confirmed hands-free is run by one window only, the one that answered or the one that speaks", () => {
  const { holder, events, heard, streams, set } = setup();
  const confirm = (client) => {
    for (const frames of Object.values(heard)) frames.length = 0;
    events.broadcast({ type: "action", action: { action: "confirm-answer", answer: "confirm", proposal: { kind: "create-task", values: {} }, ...(client ? { client } : {}) } });
    return Object.fromEntries(Object.entries(heard).map(([name, frames]) => [name, actionsOf(frames).map((action) => Boolean(action.proposal))]));
  };
  holder.claim("alex", "laptop");
  set({ enabled: true, listening: true, source: "local" });
  assert.deepEqual(confirm("desktop"), { desktop: [true], laptop: [false], other: [] }, "tapped on the desktop");
  assert.deepEqual(confirm(), { desktop: [false], laptop: [true], other: [] }, "said: the window that started the voice");
  events.sseClients.delete(streams.laptop);
  assert.deepEqual(confirm(), { desktop: [true], laptop: [], other: [] }, "that window is closed: another one runs it");
  streams.desktop.write = () => { throw new Error("gone"); };
  events.sseClients.set(streams.laptop, { profileId: "alex", clientId: "laptop" });
  assert.deepEqual(confirm("desktop"), { desktop: [], laptop: [true], other: [] }, "a broken stream does not lose the proposal");
});
