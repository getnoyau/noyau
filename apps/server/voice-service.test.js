// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { VoiceService } from "./voice-service.js";

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.pipe = () => {};
  child.stdin = { end: () => {}, write: () => {} };
  child.stderr = new EventEmitter();
  child.kill = () => { child.killed = true; setImmediate(() => child.emit("exit", 0)); };
  return child;
}

test("in dictation, the sentence goes as is to the targeted agent", async () => {
  const dictated = [];
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onAction: (action) => actions.push(action),
    onDictation: (entry) => dictated.push(entry),
    listAgents: () => [{ id: "noyau-codex-1", name: "Orbit" }],
    spawnFn: () => fakeChild(),
  });

  service.dictation = "noyau-codex-1";
  await service.handle("ouvre le fichier serveur et corrige la route");
  assert.equal(actions.length, 0);
  assert.equal(dictated.length, 1);
  assert.equal(dictated[0].sessionId, "noyau-codex-1");
  assert.equal(dictated[0].text, "ouvre le fichier serveur et corrige la route");
  assert.equal(service.state().dictation, "noyau-codex-1");

  // Without a mic turned on by dictation, stopping just gives speech back to commands.
  service.stopDictation();
  assert.equal(service.state().dictation, null);
  await service.handle("ouvre le fichier serveur");
  assert.equal(dictated.length, 1);
});

// Recorded event sequences of the recogniser (one JSON line per event) for the dictation that lost words.
const events = (...list) => Buffer.from(list.map((event) => `${JSON.stringify(event)}\n`).join(""));
const dictating = (extra = {}) => {
  const dictated = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onDictation: (entry) => dictated.push(entry),
    spawnFn: () => fakeChild(),
    ...extra,
  });
  service.dictation = "noyau-codex-1";
  service.language = "fr";
  return { service, dictated };
};
const settle = (service) => service.queue;

test("dictation: sentences are written in the order they were said, even when one waits for the agent list", async () => {
  let calls = 0;
  const { service, dictated } = dictating({ listAgents: () => (++calls === 1 ? new Promise((resolve) => setTimeout(() => resolve([]), 40)) : []) });
  service.consume(events({ type: "final", text: "premiere phrase assez courte" }, { type: "final", text: "deuxieme phrase assez courte" }));
  await settle(service);
  assert.deepEqual(dictated.map((entry) => entry.text), ["premiere phrase assez courte", "deuxieme phrase assez courte"]);
});

test("an assistant that proposes a change shows a confirmation card, never writes, and keeps the answer's sources", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-assistant-"));
  try {
    const actions = [];
    const proposal = { kind: "delegate-agent", values: { goal: "sales forecast", output: "report" } };
    let mode = "propose";
    const assistant = { run: async () => (mode === "propose" ? { text: "", propose: proposal, tools: ["start_report"] } : { text: "Rien de prévu.", sources: ["Tasks"], tools: ["answer"] }) };
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, assistant, onAction: (action) => actions.push(action), spawnFn: () => fakeChild() });
    await service.handle("montre-moi les prévisions de vente la semaine prochaine");
    assert.deepEqual(actions.map((action) => action.action), ["assistant-thinking", "assistant-done", "confirm-request"]);
    assert.deepEqual(actions.at(-1).proposal, proposal);
    assert.equal(service.livePending().proposal.kind, "delegate-agent");
    mode = "answer";
    await service.handle("qu'est-ce que j'ai demain exactement");
    assert.deepEqual(actions.at(-1).sources, ["Tasks"]);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
