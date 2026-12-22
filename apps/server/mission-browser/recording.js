// SPDX-License-Identifier: AGPL-3.0-only
// A mission browser recording: the step list plus the screencast frames, encoded to a WebM video when it stops.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { heavySpawn } from "../heavy-process.js";

export const RECORDING_FRAME_INTERVAL_MS = 250;
export const MAX_RECORDING_FRAMES = 2400;
const VIDEO_FPS = 1000 / RECORDING_FRAME_INTERVAL_MS;
// A still page sends no frame: cap each pause so a replay never shows a long frozen stretch.
const MAX_FRAME_HOLD_MS = 3000;
const MAX_RECORDINGS_PER_SESSION = 20;
const VIDEO_TIMEOUT_MS = 120_000;
const spawnVideo = heavySpawn("video");
const RECORDING_ID_PATTERN = /^rec-[a-z0-9]+-[a-f0-9]{6}$/;

export const validRecordingId = (id) => RECORDING_ID_PATTERN.test(String(id || ""));
const frameName = (index) => `${String(index).padStart(6, "0")}.jpg`;

export class Recording {
  constructor({ dir, title = "", nowMs = Date.now() }) {
    this.id = `rec-${nowMs.toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    this.dir = path.join(dir, this.id);
    this.startedAtMs = nowMs;
    this.title = String(title || "").slice(0, 120);
    this.steps = [];
    this.frames = [];
    this.lastFrameAtMs = 0;
    this.writes = Promise.resolve();
    this.ready = fs.mkdir(path.join(this.dir, "frames"), { recursive: true, mode: 0o700 });
  }

  get isFull() {
    return this.frames.length >= MAX_RECORDING_FRAMES;
  }

  addStep(step) {
    this.steps.push({ ...step, offsetMs: step.atMs - this.startedAtMs });
  }

  addFrame(buffer, atMs) {
    if (this.isFull || atMs - this.lastFrameAtMs < RECORDING_FRAME_INTERVAL_MS) return false;
    this.lastFrameAtMs = atMs;
    const name = frameName(this.frames.length);
    this.frames.push({ name, offsetMs: atMs - this.startedAtMs });
    this.writes = this.writes.then(() => this.ready).then(() => fs.writeFile(path.join(this.dir, "frames", name), buffer, { mode: 0o600 })).catch(() => {});
    return true;
  }

  async stop({ nowMs = Date.now(), ffmpegPath = findFfmpeg() } = {}) {
    await this.ready;
    await this.writes;
    const meta = { id: this.id, title: this.title, startedAtMs: this.startedAtMs, endedAtMs: nowMs, steps: this.steps, frames: this.frames, hasVideo: false };
    if (ffmpegPath && this.frames.length) meta.hasVideo = await encodeVideo({ dir: this.dir, frames: this.frames, endOffsetMs: nowMs - this.startedAtMs, ffmpegPath }).catch(() => false);
    await fs.writeFile(path.join(this.dir, "meta.json"), JSON.stringify(meta), { mode: 0o600 });
    await pruneRecordings(path.dirname(this.dir));
    return summarize(meta);
  }
}

export function summarize(meta) {
  return { id: meta.id, title: meta.title, startedAtMs: meta.startedAtMs, endedAtMs: meta.endedAtMs, stepCount: meta.steps.length, frameCount: meta.frames.length, hasVideo: meta.hasVideo };
}

export async function readRecording(dir, id) {
  if (!validRecordingId(id)) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(dir, id, "meta.json"), "utf8"));
  } catch {
    return null;
  }
}

export async function listRecordings(dir) {
  const names = await fs.readdir(dir).catch(() => []);
  const metas = await Promise.all(names.filter(validRecordingId).map((id) => readRecording(dir, id)));
  return metas.filter(Boolean).map(summarize).sort((a, b) => b.startedAtMs - a.startedAtMs);
}

export function recordingFramePath(dir, id, index) {
  if (!validRecordingId(id) || !Number.isInteger(index) || index < 0 || index >= MAX_RECORDING_FRAMES) return null;
  return path.join(dir, id, "frames", frameName(index));
}

export const recordingVideoPath = (dir, id) => (validRecordingId(id) ? path.join(dir, id, "video.webm") : null);

async function pruneRecordings(dir) {
  const all = await listRecordings(dir);
  await Promise.all(all.slice(MAX_RECORDINGS_PER_SESSION).map((item) => fs.rm(path.join(dir, item.id), { recursive: true, force: true })));
}

// Frames repeat to fill the real time between them, so the video plays at the recorded pace.
export function frameRepeats(frames, endOffsetMs) {
  return frames.map((frame, index) => {
    const nextOffsetMs = index + 1 < frames.length ? frames[index + 1].offsetMs : endOffsetMs;
    const holdMs = Math.min(MAX_FRAME_HOLD_MS, Math.max(0, nextOffsetMs - frame.offsetMs));
    return Math.max(1, Math.round(holdMs / RECORDING_FRAME_INTERVAL_MS));
  });
}

export async function encodeVideo({ dir, frames, endOffsetMs, ffmpegPath }) {
  const repeats = frameRepeats(frames, endOffsetMs);
  const args = ["-loglevel", "error", "-f", "image2pipe", "-framerate", String(VIDEO_FPS), "-c:v", "mjpeg", "-i", "pipe:0", "-y", "-an", "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-deadline", "realtime", "-speed", "8", "-b:v", "1M", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", path.join(dir, "video.webm")];
  const child = spawnVideo(ffmpegPath, args, { stdio: ["pipe", "ignore", "ignore"] });
  const done = new Promise((resolve) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), VIDEO_TIMEOUT_MS);
    child.on("error", () => { clearTimeout(timer); resolve(false); });
    child.on("close", (code) => { clearTimeout(timer); resolve(code === 0); });
  });
  child.stdin.on("error", () => {});
  for (const [index, frame] of frames.entries()) {
    const buffer = await fs.readFile(path.join(dir, "frames", frame.name)).catch(() => null);
    if (!buffer) continue;
    for (let count = 0; count < repeats[index]; count += 1) {
      // An encoder that died never drains.
      if (child.stdin.destroyed) return done;
      if (!child.stdin.write(buffer)) await Promise.race([done, new Promise((resolve) => child.stdin.once("drain", resolve))]);
    }
  }
  child.stdin.end();
  return done;
}

// System ffmpeg first, else the one Playwright installs next to Chromium (it encodes VP9 from JPEG frames).
export function findFfmpeg({ env = process.env, home = os.homedir() } = {}) {
  if (env.NOYAU_FFMPEG && existsSync(env.NOYAU_FFMPEG)) return env.NOYAU_FFMPEG;
  for (const dir of String(env.PATH || "").split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, "ffmpeg");
    if (existsSync(candidate)) return candidate;
  }
  const cacheDir = env.PLAYWRIGHT_BROWSERS_PATH || path.join(home, ".cache", "ms-playwright");
  let entries = [];
  try { entries = readdirSync(cacheDir).filter((name) => name.startsWith("ffmpeg-")).sort().reverse(); } catch { return null; }
  for (const entry of entries) {
    for (const binary of ["ffmpeg-linux", "ffmpeg-mac", "ffmpeg-win64.exe"]) {
      const candidate = path.join(cacheDir, entry, binary);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}
