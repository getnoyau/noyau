// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";

// Engines whose CLI answers `--version` without starting a session.
const VERSION_CHECK = new Set(["codex", "claude", "claude-design"]);
export const ERROR_LINE = /error|missing|not found|cannot|enoent|permission denied|failed|no such file/i;

// The line that says what went wrong: an "Error:" line over a stack frame or a blank line.
export function firstErrorLine(text) {
  const lines = String(text || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split("\n").map((line) => line.trim()).filter(Boolean);
  const code = (item) => /^(at\s|throw\s|\^|file:\/\/|node:internal)/.test(item);
  const line = lines.find((item) => /^\w*Error:/.test(item)) || lines.find((item) => ERROR_LINE.test(item) && !code(item)) || lines.find((item) => !code(item)) || lines[0] || "";
  return line.slice(0, 240);
}

function runVersion(command, timeoutMs) {
  return new Promise((resolve) => {
    execFile(command, ["--version"], { timeout: timeoutMs, env: process.env }, (error, stdout, stderr) => {
      if (!error) return resolve({ ok: true });
      resolve({ ok: false, error: firstErrorLine(`${stderr || ""}\n${error.code === "ENOENT" ? `${command}: command not found` : ""}\n${stdout || ""}\n${error.message || ""}`) || "exited with an error" });
    });
  });
}

// Cheap, cached "does the CLI start at all" check; a failed launch can also mark an engine down.
export class EngineHealth {
  constructor({ commands = {}, run = runVersion, ttlMs = 3 * 60_000, timeoutMs = 10_000, now = () => Date.now() } = {}) {
    Object.assign(this, { commands, run, ttlMs, timeoutMs, now });
    this.cache = new Map();
    this.pending = new Map();
  }

  async check(engine, { fresh = false } = {}) {
    const command = this.commands[engine];
    if (!command) return { ok: true };
    const cached = this.cache.get(engine);
    if (!fresh && cached && this.now() - cached.at < this.ttlMs) return cached.result;
    if (!VERSION_CHECK.has(engine)) return { ok: true };
    if (!this.pending.has(engine)) {
      this.pending.set(engine, Promise.resolve(this.run(command, this.timeoutMs)).catch((error) => ({ ok: false, error: firstErrorLine(error?.message) || "check failed" }))
        .then((result) => { this.cache.set(engine, { at: this.now(), result }); return result; })
        .finally(() => this.pending.delete(engine)));
    }
    return this.pending.get(engine);
  }

  // The engine was just installed again: what was known about it is out of date.
  forget(engine) { this.cache.delete(engine); }

  // A CLI that died at launch: skip the engine for new agents until the cache expires.
  markFailed(engine, error) { this.cache.set(engine, { at: this.now(), result: { ok: false, error: String(error || "exited at start").slice(0, 240) } }); }
}
