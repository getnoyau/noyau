// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

const REQUEST_ID = /^[A-Za-z0-9_.:-]{6,64}$/;

// Every request carries an id, echoed as X-Request-Id and printed with its error lines.
export function requestIdMiddleware(request, response, next) {
  const given = String(request.headers["x-request-id"] || "");
  request.id = REQUEST_ID.test(given) ? given : crypto.randomBytes(6).toString("hex");
  response.setHeader("X-Request-Id", request.id);
  requestContext.run({ id: request.id, method: request.method, path: String(request.originalUrl || request.url || "").split("?")[0] }, next);
}

const requestContext = new AsyncLocalStorage();
const mask = (text) => text
  .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//***@")
  .replace(/\b(bearer|token|key|secret|password)([=:\s]+)\S+/gi, "$1$2***");

// A failure deliberately ignored on a request path still leaves one JSON line, tied to its request id;
// never a body, and credentials found in the message are masked.
// ignoreMatch: a message that means a normal absence (tmux session gone); repeatMs: a background job failing on every
// round logs the same failure once per period, not on each round.
/**
 * @param {string} where
 * @param {any} error
 * @param {{ ignore?: string[], ignoreMatch?: RegExp, repeatMs?: number, log?: Pick<Console, "warn" | "error">, now?: number }} [options]
 */
export function logSwallowed(where, error, { ignore = [], ignoreMatch, repeatMs = 0, log = console, now = Date.now() } = {}) {
  if (error?.code && ignore.includes(error.code)) return;
  if (ignoreMatch?.test(`${error?.message ?? error ?? ""}\n${error?.stderr ?? ""}`)) return;
  const request = requestContext.getStore();
  const message = mask(String(error?.message ?? error ?? ""));
  if (repeatMs) {
    const key = `${where}|${error?.code ?? ""}|${message}`;
    if (now - (lastLogged.get(key) ?? -Infinity) < repeatMs) return;
    if (lastLogged.size > 500) lastLogged.clear();
    lastLogged.set(key, now);
  }
  log.warn(JSON.stringify({
    level: "warn",
    event: "swallowed",
    at: new Date().toISOString(),
    where,
    requestId: request?.id,
    method: request?.method,
    path: request?.path,
    code: error?.code,
    message: message.length > 200 ? `${message.slice(0, 200)}…` : message,
  }));
}

const lastLogged = new Map();

export function logEvent(level, event, details = {}, { log = console, now = () => new Date() } = {}) {
  const request = requestContext.getStore();
  const clean = (value) => typeof value === "string" ? mask(value) : Array.isArray(value) ? value.map(clean) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)])) : value;
  const entry = scrubPrivate(clean({ ...details, level, event, at: now().toISOString(), requestId: request?.id }));
  (log[level === "info" ? "log" : level] || log.log).call(log, JSON.stringify(entry));
}

export const swallow = (where, options) => (error) => logSwallowed(where, error, options);

// tmux answers this when the session or its server is already gone: an absence, not a failure.
export const TMUX_GONE = /can't find (session|pane|window)|no server running|session not found|error connecting to/i;
export const HOURLY = 60 * 60_000;

// Background jobs that fail in a loop: exponential backoff, one journal line when it starts failing, then
// only at 2, 4, 8… consecutive failures, and one when it recovers. Their state is shown to admins.
// Error code of work put off on purpose (memory pressure): counted as skipped, not as a failure.
export const TASK_PAUSED = "TASK_PAUSED";

export class BackgroundTasks {
  constructor({ now = () => Date.now(), log = console, baseMs = 60_000, maxMs = 60 * 60_000 } = {}) {
    this.now = now;
    this.log = log;
    this.baseMs = baseMs;
    this.maxMs = maxMs;
    this.tasks = new Map();
  }

  // options: label (journal and admin screen), baseMs/maxMs (backoff bounds for this task).
  state(name, options = {}) {
    if (!this.tasks.has(name)) this.tasks.set(name, { name, label: name, runs: 0, failures: 0, skipped: 0, lastOkAt: null, lastFailureAt: null, lastError: null, nextAttemptAt: null });
    const task = this.tasks.get(name);
    if (options.label) task.label = options.label;
    if (options.baseMs || options.maxMs) task.backoff = { baseMs: options.baseMs || this.baseMs, maxMs: options.maxMs || this.maxMs };
    return task;
  }

  define(name, options) { this.state(name, options); return this; }

  ready(name) {
    const task = this.tasks.get(name);
    return !task?.nextAttemptAt || this.now() >= task.nextAttemptAt;
  }

  succeed(name) {
    const task = this.state(name);
    if (task.failures) this.log.warn?.(JSON.stringify(scrubPrivate({ level: "warn", event: "background_task_recovered", at: new Date(this.now()).toISOString(), task: name, failures: task.failures })));
    Object.assign(task, { runs: task.runs + 1, failures: 0, lastOkAt: new Date(this.now()).toISOString(), lastError: null, nextAttemptAt: null });
  }

  fail(name, error) {
    const task = this.state(name);
    task.runs += 1;
    task.failures += 1;
    const message = String(error?.message || error).slice(0, 300);
    const { baseMs, maxMs } = task.backoff || this;
    const delay = Math.min(maxMs, baseMs * 2 ** (task.failures - 1));
    Object.assign(task, { lastFailureAt: new Date(this.now()).toISOString(), lastError: message, nextAttemptAt: this.now() + delay });
    if ((task.failures & (task.failures - 1)) === 0) {
      this.log.warn?.(JSON.stringify(scrubPrivate({ level: "warn", event: "background_task_failed", at: task.lastFailureAt, task: name, failures: task.failures, retryMs: delay, message: mask(message) })));
    }
  }

  // Skipped while backing off; never throws, so callers on timers need no catch of their own.
  async run(name, fn, options = {}) {
    const task = this.state(name, options);
    if (!this.ready(name)) { task.skipped += 1; return undefined; }
    try {
      const result = await fn();
      this.succeed(name);
      return result;
    } catch (error) {
      if (error?.code === TASK_PAUSED) task.skipped += 1;
      else this.fail(name, error);
      return undefined;
    }
  }

  list() {
    return [...this.tasks.values()].map(({ backoff: _backoff, ...task }) => ({ ...task, nextAttemptAt: task.nextAttemptAt ? new Date(task.nextAttemptAt).toISOString() : null }));
  }
}

const clip = (value, size) => String(value ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, size);

// Errors caught by the client's error boundaries: a short ring for /api/health, a capped rate per account.
export class ClientErrorLog {
  constructor({ log = console, now = () => Date.now(), keep = 50, perWindow = 20, windowMs = 10 * 60_000 } = {}) {
    this.log = log;
    this.now = now;
    this.keep = keep;
    this.perWindow = perWindow;
    this.windowMs = windowMs;
    this.entries = [];
    this.total = 0;
    this.counters = new Map();
  }

  record(profileId, body = {}) {
    const time = this.now();
    const counter = this.counters.get(profileId);
    const current = counter && time - counter.since < this.windowMs ? counter : { since: time, count: 0 };
    current.count += 1;
    this.counters.set(profileId, current);
    if (current.count > this.perWindow) return false;
    const entry = {
      at: new Date(time).toISOString(),
      profileId: clip(profileId, 80),
      boundary: clip(body.boundary, 40),
      message: clip(body.message, 500),
      stack: clip(body.stack, 4000),
      componentStack: clip(body.componentStack, 2000),
      view: clip(body.view, 80),
      version: clip(body.version, 40),
      userAgent: clip(body.userAgent, 200),
    };
    this.total += 1;
    this.entries = [...this.entries, entry].slice(-this.keep);
    const firstFrame = entry.stack.split("\n").find((line) => /\bat\b|@/.test(line))?.trim() || "";
    this.log.error?.(JSON.stringify(scrubPrivate({
      level: "error", event: "client_error", at: entry.at, requestId: requestContext.getStore()?.id,
      profileId: entry.profileId, boundary: entry.boundary, view: entry.view,
      message: entry.message, frame: firstFrame.slice(0, 200), version: entry.version,
    })));
    return true;
  }

  recent() { return { total: this.total, recent: this.entries.slice(-10).reverse() }; }
}

// Written synchronously from the exception monitor: Node's default handler still prints the stack and exits.
export function recordCrash(file, error, now = new Date()) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ at: now.toISOString(), message: clip(error?.message || error, 500), stack: clip(error?.stack, 4000) })}\n`, { mode: 0o600 });
  } catch { /* the crash itself matters more */ }
}

export async function lastCrash(file) {
  return fs.readFile(file, "utf8").then((text) => { const value = JSON.parse(text); return { at: value.at, message: value.message }; }, () => null);
}

const ms = (nanoseconds) => Math.round((nanoseconds / 1e6) * 10) / 10;

export class HealthMonitor {
  constructor({ startedAt = Date.now(), resolution = 20 } = {}) {
    this.startedAt = startedAt;
    this.delay = monitorEventLoopDelay({ resolution });
    this.delay.enable();
    // The histogram covers the last few minutes, not the whole uptime: one bad hour must not mask recovery.
    this.elu = performance.eventLoopUtilization();
    this.window = setInterval(() => { this.previous = this.read(); this.previousUtilization = this.utilization(); this.delay.reset(); this.elu = performance.eventLoopUtilization(); }, 5 * 60_000);
    this.window.unref?.();
    this.previous = null;
    this.previousUtilization = null;
  }

  // Share of time the main thread was busy since the window started (0-1): delay alone misses a loop that is merely always busy.
  utilization() {
    const { utilization, active } = performance.eventLoopUtilization(this.elu);
    return active > 0 ? Math.round(utilization * 1000) / 1000 : null;
  }

  read() {
    const { delay } = this;
    return delay.count ? { p50: ms(delay.percentile(50)), p99: ms(delay.percentile(99)), max: ms(delay.max), mean: ms(delay.mean) } : null;
  }

  snapshot() {
    const memory = process.memoryUsage();
    return {
      uptimeSeconds: Math.round(process.uptime()),
      startedAt: new Date(this.startedAt).toISOString(),
      eventLoopDelayMs: this.read() || this.previous,
      eventLoopUtilization: this.utilization() ?? this.previousUtilization,
      memory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal, external: memory.external },
      pid: process.pid,
      node: process.version,
    };
  }

  stop() { clearInterval(this.window); this.delay.disable(); }
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SECRET_PARAM = /([?&](?:access_token|token|key|secret|password|sig|signature|code)=)[^&#\s"']+/gi;
const BEARER = /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const HOME_DIRS = /(\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^/\\\s"':]+/g;

// /api/health may be pasted into a bug report: no personal path, no credential-looking value.
export function scrubPrivate(value, { paths = [] } = {}) {
  const known = [...new Set(paths.filter((item) => typeof item === "string" && item.length > 1))]
    .sort((a, b) => b.length - a.length)
    .map((item) => new RegExp(escape(item), "g"));
  const text = (input) => {
    let out = input;
    for (const pattern of known) out = out.replace(pattern, "~");
    return out.replace(HOME_DIRS, "~").replace(SECRET_PARAM, "$1***").replace(BEARER, "$1 ***");
  };
  const walk = (item) => {
    if (typeof item === "string") return text(item);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, walk(child)]));
    return item;
  };
  return walk(value);
}
