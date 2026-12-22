// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { ParakeetEngine } from "./parakeet-engine.js";
import { VoiceService } from "./voice-service.js";

const GB = 1024 ** 3;

function fakeProcess() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.frames = [];
  child.stdin = { writable: true, write: (data) => { child.frames.push([data.toString("latin1", 0, 1), data.readUInt32LE(1), data.subarray(9).toString()]); } };
  child.kill = () => { child.isKilled = true; };
  child.say = (event) => child.stdout.emit("data", `${JSON.stringify(event)}\n`);
  return child;
}

function setup(options = {}) {
  const spawned = [];
  const engine = new ParakeetEngine({ root: "/srv", voiceDir: "/srv/voice", spawnFn: (binary, args) => { const child = fakeProcess(); child.script = args[0]; spawned.push(child); return child; }, ...options });
  return { engine, spawned };
}

function listen(turn) {
  const heard = [];
  turn.stdout.on("data", (chunk) => heard.push(JSON.parse(chunk)));
  return heard;
}

test("the model is loaded once for several dictations, and each hears only its own words", async () => {
  const { engine, spawned } = setup();
  const first = engine.open();
  const heardFirst = listen(first);
  spawned[0].say({ type: "ready" });
  first.stdin.write("un");
  spawned[0].say({ type: "final", turn: 1, text: "Un." });
  first.kill();
  const second = engine.open();
  const heardSecond = listen(second);
  spawned[0].say({ type: "final", turn: 1, text: "Trop tard." });
  spawned[0].say({ type: "final", turn: 2, text: "Deux." });
  second.stdin.end("deux");
  await new Promise((resolve) => { setImmediate(resolve); });
  const closed = once(second, "close");
  spawned[0].say({ type: "finished", turn: 2 });
  await closed;
  assert.equal(spawned.length, 1);
  assert.deepEqual(heardFirst.map((event) => event.text), ["Un."]);
  assert.deepEqual(heardSecond.map((event) => event.text), ["Deux."]);
  assert.deepEqual(spawned[0].frames, [["A", 1, "un"], ["R", 1, ""], ["A", 2, "deux"], ["F", 2, ""]]);
  engine.unload();
});

test("the model is unloaded after a quiet moment, never during a dictation", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { engine, spawned } = setup({ idleMs: 1000 });
  engine.open();
  t.mock.timers.tick(5000);
  // Taking over a running dictation must not leave the timer of the first one behind.
  const next = engine.open();
  t.mock.timers.tick(5000);
  assert.equal(spawned[0].isKilled, undefined);
  next.kill();
  t.mock.timers.tick(999);
  assert.equal(spawned[0].isKilled, undefined);
  t.mock.timers.tick(1);
  assert.equal(spawned[0].isKilled, true);
  engine.open();
  assert.equal(spawned.length, 2);
});

test("Parakeet is left out when files are missing, memory is short or it just crashed", async (t) => {
  const { default: fs } = await import("node:fs/promises");
  t.mock.method(fs, "access", async () => {});
  let free = 8 * GB;
  let time = 0;
  const { engine, spawned } = setup({ freeMemory: () => free, now: () => time });
  assert.equal(await engine.available(), true);
  free = 1 * GB;
  assert.equal(await engine.available(), false);
  free = 8 * GB;
  engine.open();
  free = 1 * GB;
  assert.equal(await engine.available(), true, "already loaded: its memory is taken");
  free = 8 * GB;
  spawned[0].emit("exit", 1);
  assert.equal(await engine.available(), false);
  time = 11 * 60_000;
  assert.equal(await engine.available(), true);
  fs.access.mock.mockImplementation(async () => { throw new Error("ENOENT"); });
  assert.equal(await engine.available(), false);
});

function service({ isAvailable = true } = {}) {
  const spawned = [];
  const dictated = [];
  const voice = new VoiceService({
    root: "/srv", dataDir: "/srv/.data", finishSettleMs: 0, onDictation: (entry) => dictated.push(entry),
    spawnFn: (_binary, args, { env }) => { const child = fakeProcess(); child.script = args[0].split("/").pop(); child.voiceDir = env.NOYAU_VOICE_DIR; spawned.push(child); return child; },
  });
  voice.installed = async () => true;
  voice.installedLanguages = async () => ["fr"];
  voice.parakeet.available = async () => isAvailable;
  return { voice, spawned, dictated, scripts: () => spawned.map((child) => child.script) };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });

test("dictation uses Parakeet in any language, spoken commands stay on the small model", async () => {
  const { voice, spawned, dictated, scripts } = service();
  await voice.startStream("en,fr", { isDictating: true });
  const state = await voice.startDictation("agent-a");
  assert.deepEqual([state.engine, state.language, scripts()], ["parakeet", "en", ["voice-parakeet.py"]]);
  voice.pushAudio(Buffer.from("son"));
  spawned[0].say({ type: "final", turn: 1, text: "Relance la compilation. Envoie le message." });
  await settle();
  assert.deepEqual([dictated[0].text, dictated[0].send], ["Relance la compilation.", true]);
  voice.stopDictation();
  await settle();
  assert.deepEqual(scripts(), ["voice-parakeet.py", "voice-listener.py"]);
  await voice.startDictation("agent-b");
  assert.equal(voice.state().engine, "parakeet");
  assert.equal(scripts().filter((name) => name === "voice-parakeet.py").length, 1);
  voice.stop();
  voice.parakeet.unload();
});

test("a Parakeet that dies while loading hands the dictation over with the words already said", async () => {
  const { voice, spawned, scripts } = service();
  await voice.startStream("fr", { isDictating: true });
  await voice.startDictation("agent-a");
  voice.pushAudio(Buffer.from("déjà dit"));
  const written = [];
  const spawnFn = voice.heavySpawnFn;
  voice.heavySpawnFn = (...args) => { const child = spawnFn(...args); child.stdin.write = (data) => written.push(data.toString()); return child; };
  spawned[0].emit("exit", 1);
  await settle();
  const state = voice.state();
  assert.deepEqual([state.engine, state.dictation, state.listening, state.error], ["vosk", "agent-a", true, null]);
  assert.deepEqual(scripts(), ["voice-parakeet.py", "voice-listener.py"]);
  assert.deepEqual(written, ["déjà dit"]);
  assert.deepEqual(spawned.map((child) => child.voiceDir), ["/srv/.data/voice", "/srv/.data/voice"], "libraries come from the data folder");
  voice.stop();
});

test("stopping waits for the last sentence, and not for a recogniser that died", async () => {
  const { voice, spawned, dictated } = service();
  await voice.startStream("fr", { isDictating: true });
  await voice.startDictation("agent-a");
  const finishing = voice.finish();
  await settle();
  spawned[0].say({ type: "final", turn: 1, text: "La fin." });
  spawned[0].say({ type: "finished", turn: 1 });
  assert.equal((await finishing).listening, false);
  assert.equal(dictated[0].text, "La fin.");

  voice.finishSettleMs = 20;
  await voice.startStream("fr", { isDictating: true });
  await voice.startDictation("agent-a");
  const started = Date.now();
  const dying = voice.finish();
  spawned[0].emit("exit", 1);
  await dying;
  assert.ok(Date.now() - started < 1000);
});

test("without Parakeet, dictation works as before", async () => {
  const { voice, scripts } = service({ isAvailable: false });
  await voice.startStream("en,fr", { isDictating: true });
  const state = await voice.startDictation("agent-a");
  assert.deepEqual([state.engine, state.language, state.requestedLanguage, scripts()], ["vosk", "fr", "en", ["voice-listener.py"]]);
  voice.stop();
});
