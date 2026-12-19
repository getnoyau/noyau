// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createVoiceBroadcast } from "../apps/server/voice-broadcast.js";

const socket = () => Object.assign(new EventEmitter(), { readyState: 1, sent: [], send(text) { this.sent.push(text); } });
const silentLog = () => { const lines = []; return { lines, log: (line) => lines.push(["log", line]), warn: (line) => lines.push(["warn", line]) }; };

test("native app: dictated text reaches the owner's voice socket when no SSE stream is open", () => {
  const log = silentLog();
  const voice = createVoiceBroadcast({ audience: () => ({ profileId: "owner", clientId: null }), log });
  const phone = socket();
  voice.addSocket(phone, "owner");
  const action = { action: "dictate", sessionId: "agent-a", text: "corrige le test du panier" };
  assert.deepEqual(voice.broadcast({ type: "action", action }), { sse: 0, ws: 1 });
  assert.deepEqual(JSON.parse(phone.sent[0]), { type: "action", action });
});

test("voice events go only to the account that holds the mic, over SSE and sockets", () => {
  const voice = createVoiceBroadcast({ audience: () => ({ profileId: "owner", clientId: null }), log: silentLog() });
  const frames = [];
  voice.sseClients.set({ write: (frame) => frames.push(frame) }, { profileId: "owner", clientId: "" });
  voice.sseClients.set({ write: () => assert.fail("other account") }, { profileId: "other", clientId: "" });
  const mine = socket(); const theirs = socket();
  voice.addSocket(mine, "owner"); voice.addSocket(theirs, "other");
  assert.deepEqual(voice.broadcast({ type: "partial", partial: { text: "bon" } }), { sse: 1, ws: 1 });
  assert.equal(frames[0], `data: ${JSON.stringify({ type: "partial", partial: { text: "bon" } })}\n\n`);
  assert.equal(theirs.sent.length, 0);
});

test("closed or broken voice listeners are dropped", () => {
  const voice = createVoiceBroadcast({ audience: () => ({ profileId: "owner", clientId: null }), log: silentLog() });
  const phone = socket();
  voice.addSocket(phone, "owner");
  phone.emit("close");
  assert.equal(voice.socketCount(), 0);
  voice.sseClients.set({ write: () => { throw new Error("gone"); } }, { profileId: "owner", clientId: "" });
  assert.deepEqual(voice.broadcast({ type: "state", state: {} }), { sse: 0, ws: 0 });
  assert.equal(voice.sseClients.size, 0);
});

test("dictation logs carry the session, size and listener count, never the words", () => {
  const log = silentLog();
  const voice = createVoiceBroadcast({ audience: () => ({ profileId: "owner", clientId: null }), log });
  voice.broadcast({ type: "action", action: { action: "dictate", sessionId: "agent-a", text: "mot de passe secret" } });
  assert.deepEqual(log.lines, [["warn", "[voice] dictate session=agent-a chars=19 send=false sse=0 ws=0 (no listener: text lost)"]]);
  voice.addSocket(socket(), "owner");
  voice.broadcast({ type: "action", action: { action: "dictate", sessionId: "agent-a", text: "", send: true } });
  assert.deepEqual(log.lines[1], ["log", "[voice] dictate session=agent-a chars=0 send=true sse=0 ws=1"]);
  assert.ok(log.lines.every(([, line]) => !line.includes("secret")));
});
