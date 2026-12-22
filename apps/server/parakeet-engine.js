// SPDX-License-Identifier: AGPL-3.0-only
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { heavySpawn } from "./heavy-process.js";

// Same name in scripts/voice-install.sh.
const PARAKEET_MODEL = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8";
const REQUIRED_FILES = [
  ...["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"].map((name) => path.join(PARAKEET_MODEL, name)),
  "silero_vad.onnx",
  path.join("pylibs", "sherpa_onnx"),
];
const IDLE_MS = 2 * 60_000;
// Loaded, it takes about 1.1 GB: below this much available memory the small model listens instead.
const MIN_FREE_BYTES = 2 * 1024 ** 3;
// After a crash (model damaged, out of memory), dictation stays on the small model for a while.
const RETRY_MS = 10 * 60_000;

const FRAME = { audio: "A", finish: "F", reset: "R" };

function frame(kind, turn, payload = Buffer.alloc(0)) {
  const header = Buffer.alloc(9);
  header.write(kind, 0, "latin1");
  header.writeUInt32LE(turn, 1);
  header.writeUInt32LE(payload.length, 5);
  return Buffer.concat([header, payload]);
}

// Parakeet recogniser (scripts/voice-parakeet.py): loaded by the first dictation, kept a moment for the next one, then unloaded.
export class ParakeetEngine {
  constructor({ root, voiceDir, pythonBinary = "python3", spawnFn = heavySpawn("voice"), idleMs = IDLE_MS, freeMemory = os.freemem, now = Date.now }) {
    this.script = path.join(root, "scripts", "voice-parakeet.py");
    this.voiceDir = voiceDir;
    this.pythonBinary = pythonBinary;
    this.spawnFn = spawnFn;
    this.idleMs = idleMs;
    this.freeMemory = freeMemory;
    this.now = now;
    this.process = null;
    this.isReady = false;
    this.turn = null;
    this.turnCount = 0;
    this.idleTimer = null;
    this.failedAt = -Infinity;
  }

  async available() {
    if (this.now() - this.failedAt < RETRY_MS) return false;
    if (!this.process && this.freeMemory() < MIN_FREE_BYTES) return false;
    const present = await Promise.all(REQUIRED_FILES.map((name) => fs.access(path.join(this.voiceDir, name)).then(() => true, () => false)));
    return present.every(Boolean);
  }

  // One dictation, with the shape of the child process the voice service expects: stdin, stdout, exit, close, kill.
  // `unheard` holds the audio sent before the model was ready, for the engine that takes over if it never is.
  open() {
    this.turn?.kill();
    clearTimeout(this.idleTimer);
    if (!this.process) this.load();
    const id = ++this.turnCount;
    const turn = new EventEmitter();
    turn.id = id;
    turn.unheard = this.isReady ? null : [];
    turn.stdout = new EventEmitter();
    turn.stdin = new Writable({
      write: (chunk, _encoding, done) => {
        if (this.turn === turn) { turn.unheard?.push(chunk); this.send(FRAME.audio, id, chunk); }
        done();
      },
      final: (done) => { if (this.turn === turn) this.send(FRAME.finish, id); done(); },
    });
    turn.stdin.on("error", () => {});
    turn.kill = () => { if (this.turn === turn) { this.send(FRAME.reset, id); this.end(turn); } };
    this.turn = turn;
    return turn;
  }

  load() {
    const child = this.spawnFn(this.pythonBinary, [this.script], {
      stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, NOYAU_VOICE_DIR: this.voiceDir, NOYAU_VOICE_MODEL: PARAKEET_MODEL },
    });
    this.process = child;
    this.isReady = false;
    let buffer = "";
    child.stdin.on?.("error", () => {});
    child.stdout.setEncoding?.("utf8");
    child.stdout.on("data", (chunk) => {
      if (this.process !== child) return;
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop();
      for (const line of lines) this.hear(line);
    });
    const lost = () => {
      if (this.process !== child) return;
      this.process = null;
      this.failedAt = this.now();
      clearTimeout(this.idleTimer);
      if (this.turn) this.end(this.turn);
    };
    child.on("error", lost);
    child.on("exit", lost);
  }

  hear(line) {
    let event = null;
    try { event = JSON.parse(line); } catch { return; }
    if (event.type === "ready") {
      this.isReady = true;
      if (this.turn) this.turn.unheard = null;
      return;
    }
    // Words of a dictation that was dropped meanwhile.
    if (!this.turn || event.turn !== this.turn.id) return;
    if (event.type === "finished") this.end(this.turn);
    else this.turn.stdout.emit("data", Buffer.from(`${line}\n`));
  }

  send(kind, turn, payload) {
    if (this.process?.stdin.writable) this.process.stdin.write(frame(kind, turn, payload));
  }

  end(turn) {
    this.turn = null;
    if (this.process) {
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => this.unload(), this.idleMs);
      this.idleTimer.unref?.();
    }
    setImmediate(() => { turn.emit("exit", 0); turn.emit("close", 0); });
  }

  unload() {
    const child = this.process;
    this.process = null;
    this.isReady = false;
    try { child?.kill("SIGTERM"); } catch { /* already gone */ }
  }
}
