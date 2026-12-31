// SPDX-License-Identifier: AGPL-3.0-only
// What a command still running says right now: the last line of its output, read from the file Claude Code streams it to.
import fs from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactSecrets, summarizeCall } from "./tool-activity.js";

const TAIL_BYTES = 4096;
const LINE_MAX = 160;
// Claude Code opens the output file as the command starts, a moment after it wrote the call.
const START_GAP_MS = 5_000;
// A background command that wrote nothing for this long may have died with its Claude process, which then never says so.
export const QUIET_AFTER_MS = 2 * 3600_000;
const MAX_IDS = 20;
const MAX_REMEMBERED = 200;
// A base64 line may belong to a key whose first line is out of sight.
const BARE_BASE64 = /^[A-Za-z0-9+/=]{40,}$/;

/** The folder of the session that owns this transcript: built from its own path, never from what a command printed. */
export function claudeTasksDir(transcript, root = path.join(process.platform === "darwin" ? "/private/tmp" : "/tmp", `claude-${os.userInfo().uid}`)) {
  return path.join(root, path.basename(path.dirname(transcript)), path.basename(transcript, ".jsonl"), "tasks");
}

export function lastOutputLine(text, { isCut = false } = {}) {
  const shown = redactSecrets(String(text || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")).replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*$/, "[secret redacted]");
  const lines = shown.split("\n");
  // The first line of a tail has lost its start: a token cut there would no longer be recognised.
  if (isCut) lines.shift();
  const line = lines.map((item) => item.split("\r").filter((part) => part.trim()).pop()?.replace(/[\x00-\x1f\x7f]/g, "").trim() || "").filter(Boolean).pop() || "";
  if (BARE_BASE64.test(line)) return "[secret redacted]";
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX)}…` : line;
}

async function readTail(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const length = Math.min(stat.size, TAIL_BYTES);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, stat.size - length);
    return { line: lastOutputLine(buffer.toString("utf8", 0, bytesRead), { isCut: length < stat.size }), writtenAtMs: stat.mtimeMs };
  } finally { await handle.close(); }
}

const foregroundFiles = new Map();

// Nothing names the file of a foreground command. It is the only one born with it, or none is claimed.
async function foregroundFile(dir, call, calls) {
  if (foregroundFiles.has(call.id)) return foregroundFiles.get(call.id);
  const known = new Set(calls.map((item) => item.task && `${item.task}.output`).filter(Boolean));
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => name.endsWith(".output") && !known.has(name));
  const born = await Promise.all(names.map(async (name) => ({ name, atMs: (await fs.lstat(path.join(dir, name)).catch(() => null))?.birthtimeMs || 0 })));
  const near = born.filter(({ atMs }) => atMs >= call.at - 1000 && atMs <= call.at + START_GAP_MS);
  const isAlone = calls.filter((item) => item.kind === "command" && item.status === "running").length === 1;
  if (near.length !== 1 || !isAlone) return null;
  foregroundFiles.set(call.id, near[0].name);
  if (foregroundFiles.size > MAX_REMEMBERED) foregroundFiles.delete(foregroundFiles.keys().next().value);
  return near[0].name;
}

/** Adds `line` (its last output) and `isQuiet` (a background command without news for hours) to a call in progress. */
export async function withLastLine(call, calls, { transcript, tasksDir = transcript && claudeTasksDir(transcript), now = Date.now() } = {}) {
  if (!tasksDir || call.kind !== "command" || !["running", "background"].includes(call.status)) return call;
  const name = call.task ? `${call.task}.output` : call.at ? await foregroundFile(tasksDir, call, calls) : null;
  const tail = name ? await readTail(path.join(tasksDir, name)) : null;
  const isQuiet = call.status === "background" && now - Math.max(call.at || 0, tail?.writtenAtMs || 0) > QUIET_AFTER_MS;
  return { ...call, ...(tail?.line ? { line: tail.line } : {}), ...(isQuiet ? { isQuiet } : {}) };
}

/** The light reading: the present state of the few calls a screen shows as running. */
export async function runningTools(log, ids, options) {
  const calls = log.list();
  const asked = [...new Set(ids)].slice(0, MAX_IDS).map((id) => log.calls.get(id)).filter(Boolean);
  return Promise.all(asked.map(async (call) => summarizeCall(await withLastLine(call, calls, options))));
}

const IDLE_FOR_MS = 20_000;
const SILENT_FOR_MS = 30_000;

/**
 * A command cut with its session never gets a result. It is called interrupted only once the agent has been seen idle, on a
 * readable screen, for a while, and its transcript has not moved either: a restart of the server starts this watch again.
 */
export class IdleWatch {
  constructor() { this.since = new Map(); }

  isSettled(sessionId, { isIdle, writtenAtMs, now = Date.now() }) {
    if (!isIdle) { this.since.delete(sessionId); return false; }
    if (!this.since.has(sessionId)) this.since.set(sessionId, now);
    if (this.since.size > MAX_REMEMBERED) this.since.delete(this.since.keys().next().value);
    return now - (this.since.get(sessionId) ?? now) >= IDLE_FOR_MS && Number.isFinite(writtenAtMs) && now - writtenAtMs >= SILENT_FOR_MS;
  }
}

// A script that Codex left running did answer once: only a call without any answer was cut.
export const interruptRunning = (calls) => calls.map((call) => (call.status === "running" && !call.hasAnswered ? { ...call, status: "interrupted" } : call));
