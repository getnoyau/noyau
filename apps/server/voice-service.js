// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { parseCommand, parseDictationNavigation, startsWithWakeWord } from "./voice-commands.js";
import { PENDING_TTL_MS, parseAnswer, parseIntent } from "./voice-intents.js";
import { randomUUID } from "node:crypto";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { ASSISTANT_TIMEOUT_MS } from "./voice-assistant/loop.js";
import { parseDictation } from "./dictation-commands.js";
import { heavySpawn } from "./heavy-process.js";
import { ParakeetEngine } from "./parakeet-engine.js";

// Vosk model per recognition language (scripts/voice-install.sh, NOYAU_VOICE_LANGS). French is the base install.
const VOICE_MODELS = {
  fr: "vosk-model-small-fr-0.22",
  en: "vosk-model-small-en-us-0.15",
  es: "vosk-model-small-es-0.42",
  de: "vosk-model-small-de-0.15",
};
// A phone's mic socket can drop for a moment (network switch, app paused): dictation waits for it to come back.
const STREAM_GRACE_MS = 15_000;
// End of a dictation: audio still on its way gets this long to arrive, then the recogniser gets that long to close its sentence.
const FINISH_SETTLE_MS = 150;
const FINISH_TIMEOUT_MS = 3000;
// How long an answer waits for a plugin page to say what it shows: loading it, then once it took the link.
const OPEN_WAIT_MS = 6000;
const OPEN_TAKEN_MS = 1500;
// Parakeet may still be loading when a short dictation ends.
const PARAKEET_FINISH_TIMEOUT_MS = 15_000;
// Above this many words a dictated sentence cannot be a spoken command.
const MAX_COMMAND_WORDS = 24;
// The recogniser ended before saying "ready": missing or foreign libraries, damaged model, no python3.
const NOT_STARTED = "Speech recognition could not start on this computer. On it, run scripts/voice-install.sh.";
const NO_MICROPHONE = "This computer has no microphone.";
// A recorder that has not sent one byte by then has no input to read.
const RECORD_PROBE_MS = 1500;
const LOG_DAYS = 30;

// Noyau microphone mode: the microphone feeds a transcriber, heard sentences become actions. Everything stays local.
// Dictation uses Parakeet when it is installed (all its languages at once, punctuated); Vosk does the rest and takes over without it.
export class VoiceService {
  constructor({
    root,
    dataDir,
    onAction = () => {},
    // The microphone stopped on its own: the device that is listening must hear of it.
    onStopped = () => {},
    // Returns a runner that keeps sending to the window that holds the voice now (voice-holder.js).
    keepAudience = () => (run) => run(),
    onDictation = () => {},
    onPartial = () => {},
    listAgents = () => [],
    listProjects = () => [],
    listTodos = () => [],
    listPages = () => [],
    logUtterances = false,
    assistant = null,
    profileId = () => null,
    defaultProfileId = () => null,
    recordBinary = "arecord",
    recordDevice = process.env.NOYAU_VOICE_DEVICE || "auto",
    pythonBinary = "python3",
    playBinary = "aplay",
    mixerBinary = "amixer",
    spawnFn = spawn,
    // Recognisers and decoders, not the microphone and speaker commands.
    heavySpawnFn = spawnFn === spawn ? heavySpawn("voice") : spawnFn,
    now = () => new Date(),
    streamGraceMs = STREAM_GRACE_MS,
    finishSettleMs = FINISH_SETTLE_MS,
    finishTimeoutMs = FINISH_TIMEOUT_MS,
    openWaitMs = OPEN_WAIT_MS,
    openTakenMs = OPEN_TAKEN_MS,
    parakeet = null,
  }) {
    this.root = path.resolve(root);
    this.voiceDir = path.join(path.resolve(dataDir), "voice");
    this.parakeet = parakeet || new ParakeetEngine({ root: this.root, voiceDir: this.voiceDir, pythonBinary, spawnFn: heavySpawnFn });
    this.listPages = listPages;
    this.onStopped = onStopped;
    // Every action carries the id of the utterance that caused it, so a screen can say "not what I meant" about it.
    this.onAction = (action) => onAction({ ...action, ...(this.utteranceId ? { utteranceId: this.utteranceId } : {}) });
    this.onDictation = (entry) => onDictation({ ...entry, ...(this.utteranceId ? { utteranceId: this.utteranceId } : {}) });
    this.logFile = path.join(this.voiceDir, "utterances.jsonl");
    this.settingsFile = path.join(path.resolve(dataDir), "voice-settings.json");
    this.utteranceId = null;
    this.logUtterances = logUtterances;
    // The model behind the table (voice-assistant/): null = table only.
    this.assistant = assistant;
    this.onPartial = onPartial;
    this.listAgents = listAgents;
    this.listProjects = listProjects;
    this.listTodos = listTodos;
    this.keepAudience = keepAudience;
    this.profileId = profileId;
    this.defaultProfileId = defaultProfileId;
    this.recordBinary = recordBinary;
    this.recordDevice = recordDevice;
    this.pythonBinary = pythonBinary;
    this.playBinary = playBinary;
    this.mixerBinary = mixerBinary;
    this.spawnFn = spawnFn;
    this.heavySpawnFn = heavySpawnFn;
    this.now = now;
    this.recorder = null;
    this.transcriber = null;
    this.enabled = false;
    this.speaking = false;
    this.lastHeard = null;
    this.lastAction = null;
    // Phrase being recognized: shown while speaking, before any action.
    this.partial = "";
    this.error = null;
    this.buffer = "";
    this.aliasFile = path.join(path.resolve(dataDir), "voice-aliases.json");
    // Per person: { profiles: { <profileId>: { <name>: [heard, ...] } } }.
    this.aliases = { profiles: {} };
    // Dictation: speech goes as is to an agent, without call word or command.
    this.dictation = null;
    this.pending = null;
    // Pages opened by the assistant that have not said yet what they show, by opening id.
    this.openings = new Map();
    this.openWaitMs = openWaitMs;
    this.openTakenMs = openTakenMs;
    // Finals are handled one after the other: a slow one never lets a later sentence overtake it.
    this.queue = Promise.resolve();
    this.dictationStartedMic = false;
    // Microphone kept from the last scan of available inputs.
    this.device = null;
    // "local": machine microphone. "browser": sound sent by the driving browser.
    this.source = null;
    this.streamStarting = null;
    // Language of the running model, and the one asked for (they differ when that model is not installed).
    this.language = "fr";
    this.requestedLanguage = "fr";
    this.engine = "vosk";
    this.streams = 0;
    this.streamGrace = null;
    this.streamGraceMs = streamGraceMs;
    this.finishing = null;
    this.finishSettleMs = finishSettleMs;
    this.finishTimeoutMs = finishTimeoutMs;
  }

  // Proper names come out distorted from the model: names each person associated, read from an existing file.
  // A legacy flat file has no author: it goes to the primary profile.
  async loadAliases() {
    try {
      const parsed = await readJsonFile(this.aliasFile, {});
      const valid = parsed && typeof parsed === "object" && !Array.isArray(parsed);
      this.aliases = !valid ? { profiles: {} }
        : parsed.profiles && typeof parsed.profiles === "object" ? { profiles: parsed.profiles }
          : { profiles: Object.keys(parsed).length ? { [this.fallbackOwner()]: parsed } : {} };
    } catch {
      this.aliases = { profiles: {} };
    }
    return this.aliases;
  }

  fallbackOwner() { return this.defaultProfileId() || "default"; }

  aliasesFor(profileId = this.profileId() || this.fallbackOwner()) {
    return this.aliases.profiles[profileId] || {};
  }

  withAliases(entries) {
    const own = this.aliasesFor();
    return entries.map((entry) => ({ ...entry, aliases: own[entry.name] || [] }));
  }

  get modelPath() {
    return this.modelFor("fr");
  }

  modelFor(language) {
    return path.join(this.voiceDir, VOICE_MODELS[language] || VOICE_MODELS.fr);
  }

  // Languages whose recognition model is on disk.
  async installedLanguages() {
    const ids = Object.keys(VOICE_MODELS);
    const present = await Promise.all(ids.map((id) => fs.stat(this.modelFor(id)).then((stat) => stat.isDirectory()).catch(() => false)));
    return ids.filter((_, index) => present[index]);
  }

  // Languages the person speaks, best first ("fr-FR,en"): the first with an installed model wins, else French, else any model there is.
  async resolveLanguage(languages) {
    const wanted = String(languages || "").toLowerCase().split(",").map((tag) => tag.trim().split("-")[0]).filter((id) => VOICE_MODELS[id]);
    this.requestedLanguage = wanted[0] || "fr";
    const present = await this.installedLanguages();
    return [...wanted, "fr"].find((id) => present.includes(id)) || present[0] || "fr";
  }

  // Parakeet detects the language itself: the one asked for only picks the send words shown and tried first.
  async resolveEngine(languages, isDictating) {
    const installed = await this.resolveLanguage(languages);
    return isDictating && await this.parakeet.available()
      ? { engine: "parakeet", language: this.requestedLanguage }
      : { engine: "vosk", language: installed };
  }

  // Each transcriber only reports while it is the current one: a replaced or stopped one exits quietly.
  spawnTranscriber({ engine, language }) {
    const child = engine === "parakeet" ? this.parakeet.open() : this.spawnVosk(language);
    this.transcriber = child;
    this.engine = engine;
    this.language = language;
    this.buffer = "";
    child.on("error", (error) => { if (this.transcriber === child) this.fail(child.isReady ? `Transcription indisponible: ${error.message}` : NOT_STARTED); });
    // Audio written to a recogniser that has just died must not take the server down.
    child.stdin.on?.("error", () => {});
    child.stdout.on("data", (chunk) => { if (this.transcriber === child) this.consume(chunk); });
    // An undrained stderr pipe fills up and freezes the transcriber in the middle of a dictation.
    child.stderr?.on?.("data", () => {});
    child.on("exit", () => {
      if (this.transcriber !== child || !this.enabled || this.finishing) return;
      if (engine === "parakeet") void this.replaceParakeet(child);
      else this.fail(child.isReady ? "Transcription stopped." : NOT_STARTED);
    });
    return child;
  }

  spawnVosk(language) {
    return this.heavySpawnFn(this.pythonBinary, [path.join(this.root, "scripts", "voice-listener.py")], {
      stdio: ["pipe", "pipe", "pipe"],
      env: this.voskEnv(this.modelFor(language)),
    });
  }

  voskEnv(model) { return { ...process.env, NOYAU_VOICE_DIR: this.voiceDir, NOYAU_VOICE_MODEL: model }; }

  // Parakeet died: Vosk goes on with the same dictation, starting with what was said while the model was loading.
  async replaceParakeet(child) {
    const language = await this.resolveLanguage(this.language);
    if (this.transcriber !== child) return;
    this.swapTranscriber({ engine: "vosk", language });
    for (const chunk of child.unheard || []) this.transcriber.stdin.write(chunk);
  }

  // Swaps the model without cutting the mic: the next audio goes to the new transcriber.
  swapTranscriber(choice) {
    if (!this.transcriber || (this.engine === choice.engine && this.language === choice.language)) return;
    // Parakeet hears every language: only the send words change.
    if (this.engine === "parakeet" && choice.engine === "parakeet") { this.language = choice.language; return; }
    const previous = this.transcriber;
    this.rescuePartial();
    const next = this.spawnTranscriber(choice);
    if (this.recorder) {
      try { this.recorder.stdout.unpipe?.(previous.stdin); } catch { /* deja detache */ }
      this.recorder.stdout.pipe(next.stdin);
    }
    try { previous.kill("SIGTERM"); } catch { /* already gone */ }
  }

  get piperBinary() {
    return path.join(this.voiceDir, "piper", "piper");
  }

  get voicePath() {
    return path.join(this.voiceDir, "voices", "fr_FR-siwis-medium.onnx");
  }

  // Recognition needs one model, whatever its language. Spoken answers (Piper) are optional: say() skips them when absent.
  async installed() {
    return (await this.installedLanguages()).length > 0;
  }

  state() {
    return {
      enabled: this.enabled,
      listening: Boolean(this.transcriber),
      speaking: this.speaking,
      lastHeard: this.lastHeard,
      lastAction: this.lastAction,
      partial: this.partial,
      device: this.device,
      source: this.source,
      dictation: this.dictation,
      engine: this.engine,
      language: this.language,
      requestedLanguage: this.requestedLanguage,
      error: this.error,
    };
  }

  // The headset jack and the digital mic coexist: only one of the two hears anything.
  async captureDevices() {
    const listing = await new Promise((resolve) => {
      let output = "";
      let child = null;
      try {
        child = this.spawnFn(this.recordBinary, ["-l"], { stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        resolve("");
        return;
      }
      child.stdout?.on("data", (chunk) => { output += chunk.toString("utf8"); });
      child.on("error", () => resolve(""));
      child.on("exit", () => resolve(output));
    });
    const devices = [];
    for (const match of listing.matchAll(/^(?:carte|card)\s+(\d+)[^\n]*?(?:p[ée]riph[ée]rique|device)\s+(\d+)/gim)) {
      devices.push(`plughw:${match[1]},${match[2]}`);
    }
    return devices;
  }

  // Average sound level of a device: an unplugged mic gives perfect silence.
  async deviceLevel(device, milliseconds = 700) {
    return new Promise((resolve) => {
      let child = null;
      const chunks = [];
      try {
        child = this.spawnFn(this.recordBinary, ["-D", device, "-q", "-f", "S16_LE", "-c", "1", "-r", "16000", "-t", "raw"], { stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        resolve(0);
        return;
      }
      // The device stays busy until the probe has returned: wait for its exit.
      const measure = () => {
        const audio = Buffer.concat(chunks);
        let total = 0;
        for (let index = 0; index + 1 < audio.length; index += 2) {
          const sample = audio.readInt16LE(index);
          total += sample * sample;
        }
        const count = Math.floor(audio.length / 2);
        return count ? Math.round(Math.sqrt(total / count)) : 0;
      };
      child.stdout?.on("data", (chunk) => chunks.push(chunk));
      child.on("error", () => resolve(0));
      child.on("exit", () => resolve(measure()));
      setTimeout(() => {
        try { child.kill("SIGTERM"); } catch { /* already gone */ }
        // Late or missing exit: do not block the mic start.
        setTimeout(() => resolve(measure()), 400);
      }, milliseconds);
    });
  }

  // Whether a device sends sound at all: false without a recorder (macOS) or without any input.
  async records(device) {
    return new Promise((resolve) => {
      let child = null;
      try {
        child = this.spawnFn(this.recordBinary, ["-D", device, "-q", "-f", "S16_LE", "-c", "1", "-r", "16000", "-t", "raw"], { stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        resolve(false);
        return;
      }
      let heard = false;
      let settled = false;
      const timer = setTimeout(() => done(), RECORD_PROBE_MS);
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { child.kill("SIGTERM"); } catch { /* already gone */ }
        resolve(heard);
      };
      child.stdout?.on("data", () => { heard = true; done(); });
      child.on("error", done);
      child.on("exit", done);
    });
  }

  // Raw output of an ALSA utility, without failing the mic if the tool is missing.
  async mixerOutput(args) {
    return new Promise((resolve) => {
      let output = "";
      let child = null;
      try {
        child = this.spawnFn(this.mixerBinary, args, { stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        resolve("");
        return;
      }
      child.stdout?.on("data", (chunk) => { output += chunk.toString("utf8"); });
      child.on("error", () => resolve(""));
      child.on("exit", () => resolve(output));
    });
  }

  // A mic muted in the mixer returns only silence: switch the muted inputs back on.
  async enableCapture(card) {
    const dump = await this.mixerOutput(["-c", String(card)]);
    const blocks = dump.split(/^Simple mixer control /m).slice(1);
    const restored = [];
    for (const block of blocks) {
      const name = block.match(/^'(.+)',(\d+)/);
      if (!name || !/cswitch/.test(block) || !/Capture .*\[off\]/.test(block)) continue;
      await this.mixerOutput(["-c", String(card), "sset", name[1], "cap"]);
      restored.push(name[1]);
    }
    return restored;
  }

  async pickDevice() {
    if (this.recordDevice && this.recordDevice !== "auto") return this.recordDevice;
    const devices = await this.captureDevices();
    // No listed card can still be a sound server behind "default": only sound tells.
    if (!devices.length && !(await this.records("default"))) return null;
    for (const card of new Set(devices.map((device) => device.split(":")[1].split(",")[0]))) {
      await this.enableCapture(card);
    }
    let best = { device: devices[0] || "default", level: -1 };
    for (const device of devices) {
      const level = await this.deviceLevel(device);
      if (level > best.level) best = { device, level };
    }
    // The driver takes a moment to release the probed input: without this pause, the real open fails.
    if (devices.length) await new Promise((resolve) => { setTimeout(resolve, 350); });
    return best.device;
  }

  async start(language, { isDictating = false } = {}) {
    if (this.finishing) await this.finishing;
    if (this.transcriber) return this.state();
    if (!(await this.installed())) {
      this.error = "Moteurs vocaux absents: lancer scripts/voice-install.sh.";
      this.enabled = false;
      return this.state();
    }
    this.error = null;
    this.enabled = true;
    await this.loadAliases();

    this.source = "local";
    const recordArgs = ["-q", "-f", "S16_LE", "-c", "1", "-r", "16000", "-t", "raw"];
    const device = await this.pickDevice();
    if (device === null) {
      this.enabled = false;
      this.source = null;
      this.error = NO_MICROPHONE;
      return this.state();
    }
    if (device) recordArgs.unshift("-D", device);
    this.device = device;
    const choice = await this.resolveEngine(language, isDictating);
    const recorder = this.spawnFn(this.recordBinary, recordArgs, { stdio: ["ignore", "pipe", "ignore"] });
    this.recorder = recorder;
    const transcriber = this.spawnTranscriber(choice);
    recorder.stdout.pipe(transcriber.stdin);
    recorder.on("error", (error) => { if (this.recorder === recorder) this.fail(`Micro indisponible: ${error.message}`); });
    // A mic already taken by another application errors out: saying so beats silence.
    recorder.on("exit", (code) => { if (this.recorder === recorder && this.enabled && code) this.fail(`Microphone ${device} unavailable: input is busy.`); });
    return this.state();
  }

  // Browser mic: sound arrives over the network, only transcription runs here.
  // This is what allows driving Noyau from a machine other than the one hosting it.
  // Dictation is requested right after the stream opens: it waits for that start instead of turning on the host mic.
  startStream(language, { isDictating = false } = {}) {
    if (!this.streamStarting) this.streamStarting = this.openStream(language, isDictating).finally(() => { this.streamStarting = null; });
    return this.streamStarting;
  }

  async openStream(language, isDictating) {
    if (this.finishing) await this.finishing;
    if (this.transcriber && this.source === "browser") {
      if (language) this.swapTranscriber(await this.resolveEngine(language, isDictating || Boolean(this.dictation)));
      return this.state();
    }
    // Switching from the host mic to the browser keeps the agent in dictation.
    const dictation = this.dictation;
    if (this.transcriber) this.stop();
    this.dictation = dictation;
    if (!(await this.installed())) {
      this.error = "Moteurs vocaux absents: lancer scripts/voice-install.sh.";
      this.enabled = false;
      return this.state();
    }
    this.error = null;
    this.enabled = true;
    this.source = "browser";
    this.device = null;
    await this.loadAliases();
    this.spawnTranscriber(await this.resolveEngine(language, isDictating || Boolean(dictation)));
    return this.state();
  }

  // A browser mic socket opened or closed. With dictation on, a dropped socket gets a grace period to come back
  // instead of stopping everything: only the person, or a mic that never returns, ends the dictation.
  streamOpened() {
    this.streams += 1;
    clearTimeout(this.streamGrace);
    this.streamGrace = null;
  }

  streamClosed(onStopped = () => {}) {
    this.streams = Math.max(0, this.streams - 1);
    if (this.streams > 0 || this.source !== "browser") return false;
    if (!this.dictation) { onStopped(this.stop()); return true; }
    clearTimeout(this.streamGrace);
    this.streamGrace = setTimeout(() => {
      this.streamGrace = null;
      if (this.streams > 0 || this.source !== "browser") return;
      this.error = "Browser microphone disconnected. Dictation stopped.";
      onStopped(this.stop());
    }, this.streamGraceMs);
    this.streamGrace.unref?.();
    return false;
  }

  pushAudio(chunk) {
    if (this.source !== "browser" || !this.transcriber?.stdin?.writable) return false;
    // What Noyau says must not come back through the remote mic.
    if (this.speaking || this.finishing) return true;
    this.transcriber.stdin.write(Buffer.from(chunk));
    return true;
  }

  // Dictation on an agent: turn the mic on if needed and turn it off when leaving if we turned it on.
  // A recorded clip (a Telegram voice note): ffmpeg decodes it to 16 kHz mono PCM for the same local Vosk listener.
  // Resolves to the heard text, or null when ffmpeg, the model or any word is missing.
  async transcribeClip(buffer, { language = "en", timeoutMs = 120_000, ffmpegBinary = "ffmpeg" } = {}) {
    const wanted = String(language || "").toLowerCase().split("-")[0];
    const languages = [...new Set([wanted, "en", "fr", ...Object.keys(VOICE_MODELS)])].filter((item) => VOICE_MODELS[item]);
    let model = null;
    for (const item of languages) {
      if (await fs.stat(this.modelFor(item)).then((stat) => stat.isDirectory()).catch(() => false)) { model = this.modelFor(item); break; }
    }
    if (!model) return null;
    return new Promise((resolve) => {
      const decoder = this.heavySpawnFn(ffmpegBinary, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] });
      const listener = this.heavySpawnFn(this.pythonBinary, [path.join(this.root, "scripts", "voice-listener.py")], { stdio: ["pipe", "pipe", "ignore"], env: this.voskEnv(model) });
      const heard = [];
      let output = "";
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        for (const child of [decoder, listener]) { try { child.kill?.("SIGKILL"); } catch {} }
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      timer.unref?.();
      decoder.on("error", () => finish(null));
      listener.on("error", () => finish(null));
      decoder.stdin.on("error", () => {});
      listener.stdin.on("error", () => {});
      decoder.stdout.pipe(listener.stdin);
      listener.stdout.on("data", (chunk) => {
        output += chunk.toString("utf8");
        const lines = output.split("\n");
        output = lines.pop();
        for (const line of lines) {
          try { const event = JSON.parse(line); if (event.type === "final" && event.text) heard.push(event.text); } catch {}
        }
      });
      listener.on("close", () => finish(heard.join(" ").trim() || null));
      decoder.stdin.end(buffer);
    });
  }

  // `browser`: the words come from a device's microphone, so a recogniser that just failed never turns the host's on.
  async startDictation(sessionId, { language, browser = false } = {}) {
    const target = String(sessionId || "").trim();
    if (!target) throw new Error("Dictation agent missing.");
    if (this.finishing) await this.finishing;
    if (this.streamStarting) await this.streamStarting;
    const wasListening = Boolean(this.transcriber);
    if (!wasListening && browser) return this.state();
    if (!wasListening) {
      const state = await this.start(language, { isDictating: true });
      if (!state.listening) return this.state();
      this.dictationStartedMic = true;
    } else if (language || this.engine !== "parakeet") {
      this.swapTranscriber(await this.resolveEngine(language || this.requestedLanguage, true));
    }
    this.dictation = target;
    return this.state();
  }

  stopDictation() {
    this.dictation = null;
    // Stopped while waiting for a lost browser mic: nothing is left to wait for.
    if (this.streamGrace) return this.stop();
    if (this.dictationStartedMic) {
      this.dictationStartedMic = false;
      return this.stop();
    }
    // Still listening for spoken commands: that does not need the large model.
    if (this.engine === "parakeet") void this.resolveEngine(this.requestedLanguage, false).then((choice) => { if (!this.dictation) this.swapTranscriber(choice); });
    return this.state();
  }

  // Ends a dictation without losing its last words: the recogniser only closes a sentence after a silence, so a person
  // who stops right after speaking would see them in the preview and never in the message.
  finish() {
    if (!this.transcriber || !this.dictation) return Promise.resolve(this.stop());
    if (!this.finishing) this.finishing = this.flushTranscriber(this.transcriber).finally(() => { this.finishing = null; });
    return this.finishing;
  }

  async flushTranscriber(child) {
    const recorder = this.recorder;
    this.recorder = null;
    // Watched from the start: a recogniser that dies meanwhile closes only once.
    const closed = new Promise((resolve) => { child.once("close", resolve); });
    try { recorder?.kill("SIGTERM"); } catch { /* already gone */ }
    await new Promise((resolve) => { setTimeout(resolve, this.finishSettleMs); });
    if (this.transcriber !== child) return this.state();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, this.engine === "parakeet" ? Math.max(this.finishTimeoutMs, PARAKEET_FINISH_TIMEOUT_MS) : this.finishTimeoutMs);
      void closed.then(() => { clearTimeout(timer); resolve(); });
      try { child.stdin.end(); } catch { resolve(); }
    });
    return this.transcriber === child ? this.stop() : this.state();
  }

  fail(message) {
    this.error = message;
    this.onStopped(this.stop());
  }

  stop() {
    this.rescuePartial();
    clearTimeout(this.streamGrace);
    this.streamGrace = null;
    this.enabled = false;
    this.dictation = null;
    this.dictationStartedMic = false;
    this.partial = "";
    for (const child of [this.recorder, this.transcriber]) {
      try { child?.kill("SIGTERM"); } catch { /* already gone */ }
    }
    this.recorder = null;
    this.transcriber = null;
    this.source = null;
    return this.state();
  }

  consume(chunk) {
    this.buffer += chunk.toString("utf8");
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let payload = null;
      try { payload = JSON.parse(line); } catch { continue; }
      if (payload.type === "error") this.fail(payload.message);
      if (payload.type === "ready" && this.transcriber) this.transcriber.isReady = true;
      if (payload.type === "partial") {
        this.partial = String(payload.text || "");
        this.onPartial({ text: this.partial, at: this.now().toISOString() });
        continue;
      }
      if (payload.type !== "final" || !payload.text) continue;
      this.partial = "";
      // The target is the one of the moment it was said: a stop right after must not send the sentence nowhere.
      const dictation = this.dictation;
      const inWindow = this.keepAudience();
      this.queue = this.queue.then(() => inWindow(() => this.handle(payload.text, { dictation }))).catch(() => {});
      // A sentence without the call word triggers nothing: its preview must go too.
      this.onPartial({ text: "", at: this.now().toISOString() });
    }
  }

  // Voice commands, and sentences that nearly were one, are kept 30 days in a file only the owner reads, so that a misunderstood
  // command can become a test case. Plain dictation is the person's own message: it is never stored.
  async handle(text, options = {}) {
    if (!this.logUtterances) return this.handleSentence(text, options);
    const id = randomUUID();
    this.utteranceId = id;
    this.nearMiss = false;
    let result = null;
    try {
      result = await this.handleSentence(text, options);
      return result;
    } finally {
      await this.logUtterance(id, text, result, Boolean(options.dictation ?? this.dictation));
    }
  }

  async logSettings() {
    const stored = await readJsonFile(this.settingsFile, {}).catch(() => ({}));
    const lines = (await fs.readFile(this.logFile, "utf8").catch(() => "")).split("\n").filter(Boolean).length;
    return { enabled: stored?.logCommands !== false, entries: lines };
  }

  async setLogEnabled(enabled) {
    await writeJsonAtomic(this.settingsFile, { ...(await readJsonFile(this.settingsFile, {})), logCommands: Boolean(enabled) });
    if (!enabled) await this.clearLog();
    return this.logSettings();
  }

  async clearLog() {
    await fs.rm(this.logFile, { force: true });
    return this.logSettings();
  }

  // What is worth keeping: a command that ran, a card, a refusal, a send word, or dictation that looked like a command.
  loggable(result, isDictation) {
    if (!result) return false;
    if (result.action === "dictate") return Boolean(result.send) || this.nearMiss;
    if (result.action === "unknown") return !result.isAside;
    return true;
  }

  async logUtterance(id, heard, result, isDictation) {
    const spoken = String(heard || "").trim();
    if (!spoken || !this.loggable(result, isDictation)) return;
    if ((await this.logSettings()).enabled === false) return;
    const what = { action: result.action, ...(result.name ? { name: result.name } : {}), ...(result.view ? { view: result.view } : {}), ...(result.proposal ? { kind: result.proposal.kind } : {}), ...(result.answer ? { answer: result.answer } : {}), ...(result.tools ? { tools: result.tools, failed: result.failed } : {}) };
    // A send word ends a message: the message itself is not kept, only that it was sent.
    const isSend = result.action === "dictate" && result.send && !this.nearMiss;
    const line = JSON.stringify({ id, at: this.now().toISOString(), heard: isSend ? "" : spoken.slice(0, 300), dictation: isDictation, result: isSend ? { action: "send" } : what });
    try {
      await fs.mkdir(this.voiceDir, { recursive: true });
      await fs.appendFile(this.logFile, `${line}\n`, { mode: 0o600 });
      if (!this.prunedAt || this.now().getTime() - this.prunedAt > 86_400_000) { this.prunedAt = this.now().getTime(); await this.pruneLog(); }
    } catch { /* a log that cannot be written never stops the dictation */ }
  }

  async pruneLog() {
    const limit = this.now().getTime() - LOG_DAYS * 86_400_000;
    const lines = (await fs.readFile(this.logFile, "utf8").catch(() => "")).split("\n").filter(Boolean);
    const kept = lines.filter((line) => { try { return Date.parse(JSON.parse(line).at) >= limit; } catch { return false; } });
    if (kept.length !== lines.length) await fs.writeFile(this.logFile, kept.length ? `${kept.join("\n")}\n` : "", { mode: 0o600 });
  }

  // "Not what I meant": the line stays in the log, marked, for the script that turns it into a test row.
  async markUtterance(id) {
    const lines = (await fs.readFile(this.logFile, "utf8").catch(() => "")).split("\n").filter(Boolean);
    let found = false;
    const next = lines.map((line) => {
      try { const entry = JSON.parse(line); if (entry.id === id) { found = true; return JSON.stringify({ ...entry, marked: true }); } } catch { /* keep as is */ }
      return line;
    });
    if (found) await fs.writeFile(this.logFile, `${next.join("\n")}\n`, { mode: 0o600 });
    return found;
  }

  async handleSentence(text, { dictation = this.dictation } = {}) {
    // What Piper says must not loop back into the mic.
    if (this.speaking) return null;
    const spokenText = String(text || "").trim();
    if (dictation && !spokenText) return null;
    // A long sentence in dictation is text, never a command: it must not wait for the agent lists either.
    if (dictation && spokenText.split(/\s+/).length > MAX_COMMAND_WORDS) return this.dictate(spokenText, dictation);
    // The list may need tmux: wait for it rather than aim at a dead input.
    const [agents, projects, pages] = await Promise.all([this.listAgents(), this.listProjects(), Promise.resolve(this.listPages()).catch(() => [])]);
    const known = { agents: this.withAliases(agents || []), projects: this.withAliases(projects || []), pages: pages || [] };
    // A card waits for yes / no, or a choice: the answer is never dictated or taken for a command.
    const pending = this.livePending();
    if (pending && spokenText) {
      const answer = parseAnswer(spokenText, pending);
      if (answer) return this.answerPending(answer, spokenText);
    }
    // Tasks are only read when the sentence may be about one.
    const todos = /\b(marque|coch|termin|fini|cl[oô]tur|clore|mark|complet|finish|check|tick|close|valid)/i.test(spokenText) ? await Promise.resolve(this.listTodos()).catch(() => []) : [];
    const intent = spokenText ? parseIntent(spokenText, { ...known, todos, now: this.now(), isDictating: Boolean(dictation) }) : null;
    if (intent && intent.action !== "unknown") return this.emitIntent(intent, spokenText);
    // While dictating, a half-understood command is just text: nothing the person said is dropped.
    if (intent?.understood && dictation) this.nearMiss = true;
    if (intent?.understood && !dictation) return (await this.askAssistant(spokenText, known)) || this.reportUnknown(spokenText, intent.understood);
    // In dictation, the sentence is the message: only a called or clearly navigating sentence is a command, a final send word sends.
    if (dictation) {
      const spoken = spokenText;
      // "Noyau, ouvre la conversation Noyau" while dictating opens it; the words already written stay in the composer.
      const navigation = parseDictationNavigation(spoken, known);
      if (navigation) {
        this.lastHeard = { text: spoken, at: this.now().toISOString() };
        this.lastAction = { ...navigation, at: this.now().toISOString() };
        await this.onAction(navigation);
        return navigation;
      }
      // Said with the call word but understood as nothing: a near miss, worth keeping to learn from.
      // In an agent's conversation the words are for the agent, except what starts with the call word: that goes to Noyau.
      if (startsWithWakeWord(spoken)) {
        const asked = await this.askAssistant(spoken, known);
        if (asked) return asked;
        this.nearMiss = true;
      }
      return this.dictate(spoken, dictation);
    }
    const command = parseCommand(text, known);
    // Without an answer, a person whose words were misheard believes that nothing listens. Single words are often just noise.
    if (!command || command.action === "unknown") return (await this.askAssistant(text, known)) || this.reportUnknown(text);
    this.lastHeard = { text, at: this.now().toISOString() };
    this.lastAction = { ...command, at: this.now().toISOString() };
    if (command.action === "stop-listening") {
      // Told first: the client still holds the voice, and has its own microphone to turn off.
      await this.onAction(command);
      await this.say("J'arrête d'écouter.");
      this.stop();
      return command;
    }
    await this.onAction(command);
    return command;
  }

  // A plugin page opened by a link: the screen gets it, then the page says what it shows. The answer waits for that, briefly.
  openLink(action) {
    const opening = randomUUID();
    return new Promise((resolve) => {
      const entry = { link: action.link, settle: (outcome) => { clearTimeout(entry.timer); this.openings.delete(opening); resolve(outcome); } };
      const waitFor = (ms) => { clearTimeout(entry.timer); entry.timer = setTimeout(() => entry.settle({ confirmed: false, showing: null }), ms); };
      entry.taken = () => waitFor(this.openTakenMs);
      this.openings.set(opening, entry);
      waitFor(this.openWaitMs);
      Promise.resolve(this.onAction({ ...action, opening })).catch(() => entry.settle({ confirmed: false, showing: null }));
    });
  }

  // From the screen: the page took the link (link null), then shows something. Only the first page to answer counts.
  confirmOpening({ opening, link = null, showing = "" }) {
    const entry = this.openings.get(String(opening || ""));
    if (!entry) return false;
    if (!link) entry.taken();
    else entry.settle({ confirmed: link === entry.link, showing: String(showing || "").trim().slice(0, 80) || null });
    return true;
  }

  async assistantSettings() {
    const stored = await readJsonFile(this.settingsFile, {}).catch(() => ({}));
    return { available: Boolean(this.assistant), enabled: stored?.assistant !== false };
  }

  async setAssistantEnabled(enabled) {
    await writeJsonAtomic(this.settingsFile, { ...(await readJsonFile(this.settingsFile, {})), assistant: Boolean(enabled) });
    return this.assistantSettings();
  }

  // What the table did not understand goes to the model: it navigates, reads and answers. Null = not asked (the caller reports it as unknown).
  async askAssistant(text, known) {
    if (!this.assistant || (await this.assistantSettings()).enabled === false) return null;
    const heard = String(text || "").replace(/^\s*(noyau|noyaux|noyo)\b[\s,:;.!?-]*/i, "").trim();
    if (heard.split(/\s+/).length < 2) return null;
    const id = randomUUID();
    await this.onAction({ action: "assistant-thinking", id, heard });
    this.lastHeard = { text: heard, at: this.now().toISOString() };
    let result;
    try {
      result = await this.assistant.run(heard, { known, language: this.language, onAction: (action) => (action.link ? this.openLink(action) : this.onAction(action)), signal: AbortSignal.timeout(ASSISTANT_TIMEOUT_MS) });
    } catch {
      result = { text: null, tools: [] };
    }
    // The model has no room or took too long: said plainly, with the wait when it is known. The sentence itself was fine.
    if (result.busy) {
      const busy = { action: "answer", id, heard, text: "", failed: true, busy: result.busy, tools: result.tools || [] };
      this.lastAction = { ...busy, at: this.now().toISOString() };
      await this.onAction(busy);
      return busy;
    }
    // No answer (model down, unusable replies): the thinking card goes and the sentence is reported as not understood, as without a model.
    if (!result.text && !result.propose && !result.opened) {
      await this.onAction({ action: "assistant-done", id });
      return null;
    }
    // A tool proposed a change: the card is the answer; the thinking card goes and nothing is written before "Confirm".
    if (result.propose) {
      await this.onAction({ action: "assistant-done", id });
      return this.emitIntent({ action: "propose", proposal: result.propose }, heard);
    }
    const answer = { action: "answer", id, heard, text: result.text, failed: false, tools: result.tools || [], ...(result.opened ? { opened: result.opened } : {}), ...(result.sources ? { sources: result.sources } : {}), ...(result.speak ? { speak: true } : {}) };
    this.lastAction = { ...answer, at: this.now().toISOString() };
    await this.onAction(answer);
    return answer;
  }

  livePending() {
    if (this.pending && this.pending.expiresAt <= this.now().getTime()) this.pending = null;
    return this.pending || null;
  }

  // A proposal or a question becomes a card on every screen and waits a short time for the answer.
  async emitIntent(intent, heard) {
    const at = this.now().toISOString();
    let action = intent;
    if (intent.action === "propose" || intent.action === "ask-which") {
      const id = randomUUID();
      const expiresAt = this.now().getTime() + PENDING_TTL_MS;
      if (intent.action === "propose") {
        this.pending = { id, kind: "confirm", proposal: intent.proposal, expiresAt, inWindow: this.keepAudience() };
        action = { action: "confirm-request", id, proposal: intent.proposal, expiresAt };
      } else {
        this.pending = { id, kind: "choice", choices: intent.choices, expiresAt, inWindow: this.keepAudience() };
        action = { action: "ask-which", id, heard: intent.heard, choices: intent.choices.map((choice) => ({ label: choice.label })), expiresAt };
      }
    } else if (intent.action !== "view" && intent.action !== "open-project" && intent.action !== "open-agent" && intent.action !== "new-agent") {
      action = intent;
    }
    this.lastHeard = { text: heard, at };
    this.lastAction = { ...action, at };
    await this.onAction(action);
    return action;
  }

  // yes, no or a choice: by voice or from the card's buttons. Anything old or unknown is ignored.
  async answerPending({ answer, index, values = null, client = null }, heard = "", id = null) {
    const pending = this.livePending();
    if (!pending || (id && pending.id !== id)) return null;
    this.pending = null;
    // A blocked proposal (a daily cap, say) cannot be confirmed, by voice or by a tap.
    if (answer === "confirm" && pending.proposal?.values?.blocked) answer = "cancel";
    // The card may let the person edit some values (project, engine...): only keys the proposal already has, only plain strings.
    const edited = answer === "confirm" && pending.proposal && values && typeof values === "object"
      ? { ...pending.proposal, values: { ...pending.proposal.values, ...Object.fromEntries(Object.entries(values).filter(([key, value]) => key in pending.proposal.values && key !== "blocked" && (typeof value === "string" || value === null)).map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 300) : value])) } }
      : pending.proposal;
    const result = { action: "confirm-answer", id: pending.id, answer: answer === "choose" ? "choose" : answer === "confirm" ? "confirm" : "cancel", ...(answer === "confirm" ? { proposal: edited } : {}), ...(client ? { client } : {}) };
    this.lastAction = { ...result, at: this.now().toISOString() };
    // Tapped after the microphone stopped, the answer still goes only where the card is: each window that hears it runs it.
    return pending.inWindow(async () => {
      await this.onAction(result);
      if (answer === "choose" && pending.choices?.[index]) return this.emitIntent(pending.choices[index].action, heard);
      return result;
    });
  }

  // The sentence as the message, with a final send word as the only command.
  async dictate(spoken, sessionId) {
    const command = parseDictation(spoken, this.language, { isMultilingual: this.engine === "parakeet" });
    this.lastHeard = { text: spoken, at: this.now().toISOString() };
    const dictated = { action: "dictate", sessionId, text: command.text, ...(command.send ? { send: true } : {}), at: this.now().toISOString() };
    this.lastAction = dictated;
    await this.onDictation(dictated);
    return dictated;
  }

  // Words the person saw in the preview but that never closed as a sentence (the mic or the recogniser stopped): written all the same.
  rescuePartial() {
    const text = this.partial.trim();
    const sessionId = this.dictation;
    this.partial = "";
    if (!text || !sessionId) return;
    const inWindow = this.keepAudience();
    this.queue = this.queue.then(() => inWindow(() => this.dictate(text, sessionId))).catch(() => {});
  }

  // isAside: shown only, never said aloud, since the sentence was perhaps meant for someone else in the room.
  async reportUnknown(text, understood = null) {
    const heard = String(text).trim();
    const isAside = !startsWithWakeWord(heard);
    if (isAside && heard.split(/\s+/).length < 2) return null;
    const unknown = { action: "unknown", heard, isAside, ...(understood ? { understood } : {}) };
    this.lastHeard = { text: heard, at: this.now().toISOString() };
    await this.onAction(unknown);
    return unknown;
  }

  async say(text) {
    const clean = String(text || "").trim().slice(0, 400);
    if (!clean) return false;
    if (!(await fs.stat(this.piperBinary).then(() => true).catch(() => false))) return false;
    this.speaking = true;
    try {
      await new Promise((resolve, reject) => {
        const piper = this.spawnFn(this.piperBinary, ["--model", this.voicePath, "--output_raw"], { stdio: ["pipe", "pipe", "ignore"] });
        const player = this.spawnFn(this.playBinary, ["-q", "-r", "22050", "-f", "S16_LE", "-t", "raw", "-"], { stdio: ["pipe", "ignore", "ignore"] });
        piper.stdout.pipe(player.stdin);
        piper.on("error", reject);
        player.on("error", reject);
        player.on("exit", resolve);
        piper.stdin.end(clean);
      });
      return true;
    } catch {
      return false;
    } finally {
      // Let the mic settle before resuming: otherwise Noyau hears itself speak.
      setTimeout(() => { this.speaking = false; }, 250);
    }
  }
}
