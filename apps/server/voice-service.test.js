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

test("a heard sentence becomes an action, a sentence without wake word is ignored", async () => {
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onAction: (action) => actions.push(action),
    listAgents: () => [{ id: "noyau-codex-1", name: "Orbit" }],
    spawnFn: () => fakeChild(),
  });

  await service.handle("noyau ouvre l'agent orbite");
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, "open-agent");
  assert.equal(actions[0].id, "noyau-codex-1");
  assert.equal(service.state().lastHeard.text, "noyau ouvre l'agent orbite");

  // Shown as not understood, but not said aloud: it was perhaps not meant for Noyau.
  await service.handle("il faudrait ouvrir orbit demain");
  assert.deepEqual(actions[1], { action: "unknown", heard: "il faudrait ouvrir orbit demain", isAside: true });
  await service.handle("euh");
  assert.equal(actions.length, 2);
  await service.handle("noyau ouvre la porte du garage");
  assert.deepEqual(actions[2], { action: "unknown", heard: "noyau ouvre la porte du garage", isAside: false });

  // The client must hear of it, or its panel and its own microphone stay on.
  await service.handle("noyau arrête d'écouter");
  assert.equal(actions[3].action, "stop-listening");
});

test("Noyau does not react to its own voice while speaking", async () => {
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onAction: (action) => actions.push(action),
    listAgents: () => [{ id: "noyau-codex-1", name: "Orbit" }],
    spawnFn: () => fakeChild(),
  });
  service.speaking = true;
  await service.handle("noyau va sur les todos");
  assert.equal(actions.length, 0);
});

test("transcriber lines are read even when they arrive in pieces", async () => {
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onAction: (action) => actions.push(action),
    spawnFn: () => fakeChild(),
  });

  service.consume(Buffer.from('{"type":"partial","text":"noyau va"}\n{"type":"fin'));
  service.consume(Buffer.from('al","text":"noyau va sur le budget"}\n'));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(actions.length, 1);
  assert.equal(actions[0].view, "finances");
});

test("without installed engines the mic refuses to start and says so", async () => {
  const service = new VoiceService({
    root: "/tmp/noyau-absent",
    dataDir: "/tmp/noyau-absent/.data",
    spawnFn: () => fakeChild(),
  });
  const state = await service.start();
  assert.equal(state.enabled, false);
  assert.equal(state.listening, false);
  assert.match(state.error, /voice-install/);
});

test("a learned alias catches a badly transcribed proper name", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-alias-"));
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: directory,
    onAction: (action) => actions.push(action),
    // Several similar names: without an alias, none stands out.
    listAgents: () => [
      { id: "noyau-codex-1", name: "Orbit" },
      { id: "noyau-codex-2", name: "Orbit Scraper" },
      { id: "noyau-codex-3", name: "Orbit Faker" },
    ],
    spawnFn: () => fakeChild(),
  });

  await service.loadAliases();
  await service.handle("noyau ouvre l'agent obtenez");
  assert.equal(actions.at(-1).action, "unknown");

  await fs.writeFile(path.join(directory, "voice-aliases.json"), JSON.stringify({ profiles: { default: { Orbit: ["obtenez"] } } }));
  await service.loadAliases();
  await service.handle("noyau ouvre l'agent obtenez");
  assert.equal(actions.at(-1).action, "open-agent");
  assert.equal(actions.at(-1).id, "noyau-codex-1");

  await fs.rm(directory, { recursive: true, force: true });
});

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

test("turning the mic off also stops dictation", async () => {
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", spawnFn: () => fakeChild() });
  service.dictation = "noyau-claude-1";
  service.dictationStartedMic = true;
  assert.equal(service.stop().dictation, null);
  assert.equal(service.dictationStartedMic, false);
});

test("the sentence being recognized is reported before any action", () => {
  const partials = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onPartial: (entry) => partials.push(entry.text),
    spawnFn: () => fakeChild(),
  });

  service.consume(Buffer.from('{"type":"partial","text":"noyau ouvre"}\n'));
  assert.deepEqual(partials, ["noyau ouvre"]);
  assert.equal(service.state().partial, "noyau ouvre");

  // The final sentence replaces the preview: the display does not keep a dead piece of text.
  service.consume(Buffer.from('{"type":"final","text":"noyau ouvre orbit"}\n'));
  assert.equal(service.state().partial, "");
  assert.deepEqual(partials, ["noyau ouvre", ""], "clients are told to clear their preview");
});

test("the chosen mic is the one that really hears something", async () => {
  const listing = "carte 0 : sofhdadsp [sof-hda-dsp], périphérique 0 : HDA Analog\ncarte 0 : sofhdadsp [sof-hda-dsp], périphérique 7 : DMIC16kHz\n";
  const levels = { "plughw:0,0": 3, "plughw:0,7": 900 };
  const unmuted = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    recordDevice: "auto",
    spawnFn: (binary, args) => {
      const child = fakeChild();
      if (binary === "amixer") {
        const dump = "Simple mixer control 'Dmic0',0\n  Capabilities: cvolume cswitch\n  Front Left: Capture 70 [100%] [off]\n";
        setTimeout(() => { child.stdout.emit("data", Buffer.from(args[2] === "sset" ? "" : dump)); child.emit("exit", 0); }, 1);
        if (args[2] === "sset") unmuted.push(args[3]);
        return child;
      }
      if (args[0] === "-l") {
        setTimeout(() => { child.stdout.emit("data", Buffer.from(listing)); child.emit("exit", 0); }, 1);
        return child;
      }
      const amplitude = levels[args[1]] || 0;
      const audio = Buffer.alloc(3200);
      for (let index = 0; index + 1 < audio.length; index += 2) audio.writeInt16LE(amplitude, index);
      setTimeout(() => child.stdout.emit("data", audio), 1);
      return child;
    },
  });

  assert.deepEqual(await service.captureDevices(), ["plughw:0,0", "plughw:0,7"]);
  assert.equal(await service.pickDevice(), "plughw:0,7");
  // A mic muted in the mixer returns only silence: Noyau switches it back on before choosing.
  assert.deepEqual(unmuted, ["Dmic0"]);
});

test("browser sound feeds transcription without a local mic", async () => {
  const spawned = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    spawnFn: (binary, args) => { spawned.push(binary); const child = fakeChild(); child.stdin = { writable: true, chunks: [], write(data) { this.chunks.push(data); }, end() {} }; return child; },
  });
  service.installed = async () => true;

  const state = await service.startStream();
  assert.equal(state.source, "browser");
  assert.equal(state.listening, true);
  // No arecord: the sound comes from the network.
  assert.deepEqual(spawned, ["python3"]);

  assert.equal(service.pushAudio(Buffer.from([1, 0, 2, 0])), true);
  assert.equal(service.transcriber.stdin.chunks.length, 1);
  service.stop();
  assert.equal(service.state().source, null);
  assert.equal(service.pushAudio(Buffer.from([1, 0])), false);
});

test("dictation requested while the browser stream opens does not turn on the host mic", async () => {
  const spawned = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    spawnFn: (binary) => { spawned.push(binary); return fakeChild(); },
  });
  service.installed = async () => true;

  const opening = service.startStream();
  const state = await service.startDictation("noyau-claude-1");
  await opening;
  assert.equal(state.source, "browser");
  assert.equal(state.listening, true);
  assert.equal(state.dictation, "noyau-claude-1");
  assert.deepEqual(spawned, ["python3"]);
});

test("voice aliases belong to the person who taught them; legacy ones go to the primary profile", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-alias-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, "voice-aliases.json"), JSON.stringify({ Orbit: ["obtenez"] }));
  let owner = "sam";
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau", dataDir: directory, profileId: () => owner, defaultProfileId: () => "alex",
    onAction: (action) => actions.push(action),
    listAgents: () => [{ id: "noyau-codex-1", name: "Orbit" }, { id: "noyau-codex-2", name: "Orbit Scraper" }, { id: "noyau-codex-3", name: "Orbit Faker" }],
    spawnFn: () => fakeChild(),
  });
  await service.loadAliases();
  assert.deepEqual(service.aliasesFor("alex"), { Orbit: ["obtenez"] });
  await service.handle("noyau ouvre l'agent obtenez");
  assert.equal(actions.at(-1).action, "unknown", "Sam does not inherit Alex's aliases");

  await fs.writeFile(path.join(directory, "voice-aliases.json"), JSON.stringify({ profiles: { alex: { Orbit: ["obtenez"] }, sam: { "Orbit Faker": ["au bide"] } } }));
  await service.loadAliases();
  owner = "alex";
  await service.handle("noyau ouvre l'agent obtenez");
  assert.equal(actions.at(-1).id, "noyau-codex-1");
  await service.handle("noyau ouvre l'agent au bide");
  assert.equal(actions.at(-1).action, "unknown", "Alex does not inherit Sam's aliases");
});

test("dictation: a final send word sends the message instead of being written", async () => {
  const dictated = [];
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", onDictation: (entry) => dictated.push(entry), spawnFn: () => fakeChild() });
  service.dictation = "noyau-claude-1";
  await service.handle("corrige le test du panier envoie");
  await service.handle("je vais envoyer un mail à Paul");
  await service.handle("envoie");
  assert.deepEqual(dictated.map(({ text, send }) => ({ text, send })), [
    { text: "corrige le test du panier", send: true },
    { text: "je vais envoyer un mail à Paul", send: undefined },
    { text: "", send: true },
  ]);
  service.language = "en";
  await service.handle("fix the build send");
  assert.deepEqual({ text: dictated.at(-1).text, send: dictated.at(-1).send }, { text: "fix the build", send: true });
});

test("recognition follows the asked language, French when its model is missing", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-lang-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.mkdir(path.join(directory, "voice", "vosk-model-small-en-us-0.15"), { recursive: true });
  await fs.mkdir(path.join(directory, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
  const models = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: directory,
    spawnFn: (binary, args, options) => { models.push(path.basename(options.env.NOYAU_VOICE_MODEL)); return fakeChild(); },
  });
  let state = await service.startStream("en");
  assert.equal(state.language, "en");
  assert.deepEqual(models, ["vosk-model-small-en-us-0.15"]);
  // German asked but not installed: the French model takes over and the state says so.
  state = await service.startDictation("noyau-claude-1", { language: "de" });
  assert.equal(state.language, "fr");
  assert.equal(state.requestedLanguage, "de");
  assert.deepEqual(models, ["vosk-model-small-en-us-0.15", "vosk-model-small-fr-0.22"]);
  service.stop();
});

test("a replaced transcriber exiting does not stop the dictation, and stderr is drained", async () => {
  const children = [];
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", spawnFn: () => { const child = fakeChild(); children.push(child); return child; } });
  service.installed = async () => true;
  service.resolveLanguage = async (language) => language || "fr";
  await service.startStream("fr");
  service.dictation = "noyau-claude-1";
  service.swapTranscriber({ engine: "vosk", language: "en" });
  assert.equal(children[0].stderr.listenerCount("data"), 1);
  children[0].emit("exit", 0);
  assert.equal(service.state().listening, true);
  assert.equal(service.state().dictation, "noyau-claude-1");
  service.stop();
});

test("a dropped browser mic keeps the dictation for a grace period, then stops it", async () => {
  const stopped = [];
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", streamGraceMs: 30, spawnFn: () => fakeChild() });
  service.installed = async () => true;
  service.streamOpened();
  await service.startStream();
  service.dictation = "noyau-claude-1";

  // The phone reconnects in time: nothing stops.
  service.streamClosed((state) => stopped.push(state));
  service.streamOpened();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(stopped.length, 0);
  assert.equal(service.state().dictation, "noyau-claude-1");

  // It never comes back: the dictation ends and says why.
  service.streamClosed((state) => stopped.push(state));
  assert.equal(service.state().listening, true);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(stopped.length, 1);
  assert.equal(service.state().listening, false);
  assert.equal(service.state().error, "Browser microphone disconnected. Dictation stopped.");
});

test("without dictation, a closed browser mic stops right away", async () => {
  const stopped = [];
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", spawnFn: () => fakeChild() });
  service.installed = async () => true;
  service.streamOpened();
  await service.startStream();
  service.streamClosed((state) => stopped.push(state));
  assert.equal(stopped.length, 1);
  assert.equal(service.state().listening, false);
});

test("a recorded clip is decoded by ffmpeg and transcribed by the local model; without the model it gives up", async (t) => {
  const { PassThrough } = await import("node:stream");
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-clip-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const spawned = [];
  const child = (onInput) => {
    const process = new EventEmitter();
    process.stdin = new PassThrough();
    process.stdout = new PassThrough();
    process.kill = () => {};
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => onInput(process, Buffer.concat(chunks)));
    return process;
  };
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir,
    spawnFn: (binary, args, options) => {
      spawned.push({ binary, args, model: options.env?.NOYAU_VOICE_MODEL || null });
      if (binary === "ffmpeg") return child((process, input) => { process.stdout.end(Buffer.from(`pcm:${input}`)); });
      return child((process, input) => {
        process.stdout.write(`${JSON.stringify({ type: "partial", text: "run" })}\n${JSON.stringify({ type: "final", text: `heard ${input}` })}\n`);
        process.stdout.end();
        setImmediate(() => process.emit("close", 0));
      });
    },
  });
  assert.equal(await service.transcribeClip(Buffer.from("ogg"), { language: "en" }), null, "no model installed");
  await fs.mkdir(path.join(dataDir, "voice", "vosk-model-small-en-us-0.15"), { recursive: true });
  assert.equal(await service.transcribeClip(Buffer.from("ogg"), { language: "en-GB" }), "heard pcm:ogg");
  assert.deepEqual(spawned.map((item) => item.binary), ["ffmpeg", "python3"]);
  assert.match(spawned[1].model, /vosk-model-small-en-us/);
  assert.deepEqual(spawned[0].args.slice(-7), ["-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"]);
});

async function voiceDirWith(t, models) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-models-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  for (const model of models) await fs.mkdir(path.join(directory, "voice", model), { recursive: true });
  return new VoiceService({ root: "/tmp/noyau", dataDir: directory, spawnFn: () => fakeChild() });
}

test("one recognition model is enough to be installed, without the spoken answers", async (t) => {
  assert.equal(await (await voiceDirWith(t, [])).installed(), false);
  const french = await voiceDirWith(t, ["vosk-model-small-fr-0.22"]);
  assert.equal(await french.installed(), true);
  assert.deepEqual(await french.installedLanguages(), ["fr"]);
  assert.equal((await french.startStream("en,de")).listening, true, "an English browser still dictates with the French model");
  french.stop();
});

test("the first spoken language with a model wins, then French, then any model", async (t) => {
  const both = await voiceDirWith(t, ["vosk-model-small-fr-0.22", "vosk-model-small-en-us-0.15"]);
  assert.equal(await both.resolveLanguage("fr-FR,en"), "fr");
  assert.equal(await both.resolveLanguage("de,en-GB,fr"), "en");
  assert.equal(both.requestedLanguage, "de");
  assert.equal(await both.resolveLanguage("it,ja"), "fr");
  assert.equal(await both.resolveLanguage(undefined), "fr");
  assert.equal(await (await voiceDirWith(t, ["vosk-model-small-es-0.42"])).resolveLanguage("fr"), "es");
});

test("stopping right after speaking still writes the last words", async () => {
  const dictated = [];
  const child = fakeChild();
  child.stdin = {
    writable: true,
    write: () => {},
    // Like Vosk: the pending sentence only comes out when its input ends.
    end: () => setImmediate(() => { child.stdout.emit("data", Buffer.from('{"type":"final","text":"et relance la compilation"}\n')); child.emit("exit", 0); child.emit("close", 0); }),
  };
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", finishSettleMs: 1, onDictation: (entry) => dictated.push(entry), spawnFn: () => child });
  service.installed = async () => true;
  await service.startStream("fr");
  await service.startDictation("noyau-claude-1");
  service.consume(Buffer.from('{"type":"partial","text":"et relance la"}\n'));
  const [state, again] = await Promise.all([service.finish(), service.finish()]);
  assert.deepEqual(dictated.map((entry) => [entry.sessionId, entry.text]), [["noyau-claude-1", "et relance la compilation"]]);
  assert.deepEqual([state.listening, state.dictation, state.partial, state.error], [false, null, "", null]);
  assert.equal(again.listening, false);
});

test("a recogniser that never closes does not block the stop", async () => {
  const service = new VoiceService({ root: "/tmp/noyau", dataDir: "/tmp/noyau/.data", finishSettleMs: 1, finishTimeoutMs: 20, spawnFn: () => fakeChild() });
  service.installed = async () => true;
  await service.startStream("fr");
  await service.startDictation("noyau-claude-1");
  assert.equal((await service.finish()).listening, false);
});

test("in dictation, a called navigation command runs instead of being written", async () => {
  const dictated = [];
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onAction: (action) => actions.push(action),
    onDictation: (entry) => dictated.push(entry),
    listAgents: () => [{ id: "noyau-claude-1", name: "Noyau" }, { id: "noyau-codex-1", name: "Orbit" }],
    spawnFn: () => fakeChild(),
  });
  service.dictation = "noyau-codex-1";
  await service.handle("Noyau, ouvre la conversation Noyau");
  assert.equal(actions.at(-1).action, "open-agent");
  assert.equal(actions.at(-1).id, "noyau-claude-1");
  assert.equal(dictated.length, 0);
  await service.handle("la conversation Noyau");
  assert.equal(actions.length, 2);
  await service.handle("il faut ouvrir la conversation Noyau demain matin");
  assert.equal(actions.length, 2);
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

test("dictation: a sentence heard just before the stop still goes to the agent that was dictated to", async () => {
  const { service, dictated } = dictating({ listAgents: () => new Promise((resolve) => setTimeout(() => resolve([]), 20)) });
  service.consume(events({ type: "final", text: "derniere phrase avant le stop" }));
  service.stop();
  await settle(service);
  assert.equal(dictated.length, 1);
  assert.equal(dictated[0].sessionId, "noyau-codex-1");
});

test("dictation: words shown in the preview are written when the recogniser stops before closing the sentence", async () => {
  const { service, dictated } = dictating();
  service.consume(events({ type: "final", text: "une phrase fermee" }, { type: "partial", text: "et une phrase que je voyais encore en haut" }));
  service.stop();
  await settle(service);
  assert.deepEqual(dictated.map((entry) => entry.text), ["une phrase fermee", "et une phrase que je voyais encore en haut"]);
});

test("dictation: a long sentence is written at once, without waiting for the agent list", async () => {
  const { service, dictated } = dictating({ listAgents: () => new Promise(() => {}) });
  const long = Array.from({ length: 30 }, (_, index) => `mot${index}`).join(" ");
  service.consume(events({ type: "final", text: long }));
  await Promise.race([settle(service), new Promise((resolve) => setTimeout(resolve, 200))]);
  assert.equal(dictated[0]?.text, long);
});

test("while dictating, a clear task command becomes a card instead of text, and a long task sentence is not lost", async () => {
  const dictated = [];
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir: "/tmp/noyau/.data",
    onAction: (action) => actions.push(action),
    onDictation: (entry) => dictated.push(entry),
    listProjects: () => [{ id: "p1", name: "Quivote" }, { id: "p2", name: "Lantern" }],
    spawnFn: () => fakeChild(),
  });
  service.dictation = "noyau-codex-1";
  service.language = "fr";
  await service.handle("Crée une tâche pour le creger et quoi une vote pour demain pour manger un cafard.");
  assert.equal(actions.at(-1).action, "ask-which");
  assert.equal(dictated.length, 0);
  await service.handle("annule");
  // A half-understood command is written, never dropped.
  await service.handle("crée une tâche pour le projet");
  assert.equal(dictated.at(-1).text, "crée une tâche pour le projet");
  // The send word as the last sentence of the same final.
  await service.handle("Là je dis envoi. Au revoir.");
  assert.deepEqual([dictated.at(-1).text, dictated.at(-1).send], ["Là je dis envoi.", true]);
});

test("only commands and near misses are logged, never plain dictation; the log can be turned off and cleared", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-log-"));
  let clock = new Date("2026-12-21T10:00:00Z");
  const actions = [];
  const service = new VoiceService({
    root: "/tmp/noyau",
    dataDir,
    logUtterances: true,
    onAction: (action) => actions.push(action),
    onDictation: () => {},
    listAgents: () => [{ id: "a1", name: "Noyau" }],
    listPages: () => [{ id: "plugin:social/main", name: "Social", aliases: ["Social"] }],
    spawnFn: () => fakeChild(),
    now: () => clock,
  });
  const file = path.join(dataDir, "voice", "utterances.jsonl");
  const logged = async () => (await fs.readFile(file, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  try {
    await service.handle("va sur le plugin social");
    await service.handle("bonjour tout le monde");
    service.language = "fr";
    service.dictation = "a1";
    // Plain dictation is the person's own message: never stored.
    await service.handle("je pense que le dashboard affiche bien le deadline avant le deploy");
    // A near miss (a command said while dictating, half understood) is kept to learn from.
    await service.handle("crée une tâche pour le projet");
    // A send word is kept as a send, without the message.
    await service.handle("corrige le test du panier envoie");
    service.dictation = null;
    const entries = await logged();
    assert.deepEqual(entries.map((entry) => entry.heard), ["va sur le plugin social", "crée une tâche pour le projet", ""]);
    assert.deepEqual(entries[0].result, { action: "view", view: "plugin:social/main" });
    assert.deepEqual(entries[2].result, { action: "send" });
    assert.equal(entries[0].id, actions[0].utteranceId);
    assert.equal((await fs.stat(file)).mode & 0o077, 0);
    // "Not what I meant" marks the line.
    assert.equal(await service.markUtterance(entries[0].id), true);
    assert.equal(await service.markUtterance("unknown"), false);
    assert.equal((await logged())[0].marked, true);
    // 31 days later the old lines are dropped.
    clock = new Date(clock.getTime() + 31 * 86_400_000);
    service.prunedAt = 0;
    await service.handle("va sur l'accueil");
    assert.deepEqual((await logged()).map((entry) => entry.heard), ["va sur l'accueil"]);
    // Turned off: nothing more is kept, and what was kept goes.
    assert.deepEqual(await service.setLogEnabled(false), { enabled: false, entries: 0 });
    await service.handle("va sur les notes");
    assert.deepEqual(await logged(), []);
    assert.equal((await service.setLogEnabled(true)).enabled, true);
    await service.handle("va sur les notes");
    assert.equal((await logged()).length, 1);
    assert.deepEqual(await service.clearLog(), { enabled: true, entries: 0 });
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("a request the table does not understand goes to the assistant, in or out of a conversation as decided", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-assistant-"));
  try {
    const actions = [];
    const dictated = [];
    const asked = [];
    const assistant = { run: async (text, { onAction }) => { asked.push(text); await onAction({ action: "view", view: "todos" }); return { text: `Réponse à ${text}`, tools: ["navigate", "answer"] }; } };
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, assistant, logUtterances: true, onAction: (action) => actions.push(action), onDictation: (entry) => dictated.push(entry), spawnFn: () => fakeChild() });

    // Outside a conversation: no call word needed.
    const result = await service.handle("combien de tâches j'ai cette semaine");
    assert.equal(result.action, "answer");
    assert.equal(result.text, "Réponse à combien de tâches j'ai cette semaine");
    assert.deepEqual(actions.map((action) => action.action), ["assistant-thinking", "view", "answer"]);
    assert.equal(actions[0].id, actions[2].id);

    // In a conversation: speech is for the agent, unless it starts with the call word.
    service.dictation = "noyau-agent-1";
    await service.handle("alors je pense que la requête est lente", { dictation: "noyau-agent-1" });
    assert.equal(asked.length, 1);
    assert.equal(dictated.at(-1).text, "alors je pense que la requête est lente");
    const called = await service.handle("Noyau, combien de followers pour Harbor", { dictation: "noyau-agent-1" });
    assert.equal(called.action, "answer");
    assert.equal(asked.at(-1), "combien de followers pour Harbor");

    // Turned off: the table only, and the sentence is reported as before.
    await service.setAssistantEnabled(false);
    service.dictation = null;
    const off = await service.handle("combien de tâches j'ai cette semaine");
    assert.equal(off.action, "unknown");
    assert.equal(asked.length, 2);
    await service.setAssistantEnabled(true);

    // The log keeps the sentence, the tools and the outcome, never the answer text.
    const lines = (await fs.readFile(path.join(dataDir, "voice", "utterances.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const kept = lines.find((line) => line.heard.startsWith("combien de tâches"));
    assert.deepEqual(kept.result, { action: "answer", tools: ["navigate", "answer"], failed: false });
    assert.doesNotMatch(JSON.stringify(lines), /Réponse à/);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("an assistant that cannot answer clears its card and the sentence is reported as not understood", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-assistant-"));
  try {
    const actions = [];
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, assistant: { run: async () => ({ text: null, tools: [] }) }, onAction: (action) => actions.push(action), spawnFn: () => fakeChild() });
    const result = await service.handle("fais-moi un truc impossible");
    assert.equal(result.action, "unknown");
    assert.deepEqual(actions.map((action) => action.action), ["assistant-thinking", "assistant-done", "unknown"]);
    assert.equal(actions[0].id, actions[1].id);
    assert.deepEqual((await service.assistantSettings()), { available: true, enabled: true });
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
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

test("a card's edited values reach the confirmation, only for keys the proposal has, and a blocked proposal cannot be confirmed", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-assistant-"));
  try {
    const actions = [];
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, onAction: (action) => actions.push(action), spawnFn: () => fakeChild() });
    const propose = (values) => service.emitIntent({ action: "propose", proposal: { kind: "delegate-agent", values } }, "x");
    await propose({ goal: "forecast", projectId: "p1", output: "report" });
    await service.answerPending({ answer: "confirm", values: { projectId: "p2", output: "dashboard", injected: "x", goal: 7 } });
    assert.deepEqual(actions.at(-1).proposal.values, { goal: "forecast", projectId: "p2", output: "dashboard" });
    await propose({ goal: "forecast", blocked: "Daily limit reached." });
    await service.answerPending({ answer: "confirm", values: { blocked: "" } });
    assert.equal(actions.at(-1).answer, "cancel");
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("a link waits for the page: the same link confirms, another one tells what shows, silence is unconfirmed", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-opening-"));
  try {
    const page = { answer: null };
    const actions = [];
    const assistant = { run: async (_text, { onAction }) => ({ text: "ok", opened: await onAction({ action: "view", view: "plugin:a/main", link: "calendar", params: {} }), tools: [] }) };
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, assistant, openWaitMs: 60, openTakenMs: 20, spawnFn: () => fakeChild(), onAction: (action) => { actions.push(action); if (action.link) page.answer?.(action.opening); } });
    const ask = async (answer) => { page.answer = answer; return (await service.handle("fais-moi un truc inconnu")).opened; };
    assert.deepEqual(await ask((opening) => service.confirmOpening({ opening, link: "calendar", showing: "Calendar" })), { confirmed: true, showing: "Calendar" });
    assert.deepEqual(await ask((opening) => service.confirmOpening({ opening, link: "overview", showing: "Overview" })), { confirmed: false, showing: "Overview" });
    assert.deepEqual(await ask((opening) => service.confirmOpening({ opening })), { confirmed: false, showing: null });
    assert.deepEqual(await ask(null), { confirmed: false, showing: null });
    assert.equal(service.openings.size, 0);
    assert.equal(service.confirmOpening({ opening: "unknown", link: "calendar" }), false);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

test("a busy model is told as busy, not as a sentence that was not understood", async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-busy-"));
  try {
    const actions = [];
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, assistant: { run: async () => ({ text: null, busy: { minutes: 12 }, tools: [] }) }, onAction: (action) => actions.push(action), spawnFn: () => fakeChild() });
    const result = await service.handle("fais-moi un truc inconnu");
    assert.deepEqual(result.busy, { minutes: 12 });
    assert.equal(result.failed, true);
    assert.deepEqual(actions.map((action) => action.action), ["assistant-thinking", "answer"]);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});

// A recogniser that dies before "ready" (libraries built for another system) must be heard of, once.
test("a recogniser that cannot start stops the mic, says why, and never turns on the host's", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-dead-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dataDir, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
  const spawned = [];
  const stopped = [];
  const service = new VoiceService({ root: "/tmp/noyau", dataDir, onStopped: (state) => stopped.push(state), spawnFn: (command) => { const child = fakeChild(); spawned.push({ command, child }); return child; } });
  assert.equal((await service.startStream("fr")).listening, true);
  spawned[0].child.emit("exit", 1);
  assert.equal(stopped.length, 1);
  assert.equal(stopped[0].listening, false);
  assert.match(stopped[0].error, /could not start/);
  assert.equal((await service.startDictation("noyau-codex-1", { browser: true })).listening, false);
  assert.deepEqual(spawned.map((item) => item.command), ["python3"]);
});

test("Parakeet then Vosk failing ends with one message and no third recogniser", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-both-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dataDir, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
  const spawned = [];
  const stopped = [];
  let failed = false;
  const first = fakeChild();
  const parakeet = { available: async () => !failed, open: () => first };
  const service = new VoiceService({ root: "/tmp/noyau", dataDir, parakeet, onStopped: (state) => stopped.push(state), spawnFn: () => { const child = fakeChild(); spawned.push(child); return child; } });
  await service.startStream("fr", { isDictating: true });
  failed = true;
  first.emit("exit", 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(spawned.length, 1);
  spawned[0].emit("exit", 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(spawned.length, 1);
  assert.equal(stopped.length, 1);
  assert.match(stopped[0].error, /could not start/);
});

test("a computer with no microphone says so instead of listening to nothing", async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-voice-nomic-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dataDir, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
  for (const failure of ["no recorder", "no input"]) {
    const spawned = [];
    const service = new VoiceService({ root: "/tmp/noyau", dataDir, recordDevice: "auto", spawnFn: (command) => {
      const child = fakeChild();
      spawned.push(command);
      setImmediate(() => child.emit(failure === "no recorder" ? "error" : "exit", failure === "no recorder" ? new Error("ENOENT") : 1));
      return child;
    } });
    const state = await service.start();
    assert.deepEqual([state.listening, state.enabled, state.source], [false, false, null], failure);
    assert.match(state.error, /no microphone/, failure);
    assert.equal(spawned.includes("python3"), false, failure);
  }
});
