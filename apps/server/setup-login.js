// SPDX-License-Identifier: AGPL-3.0-only
// Guided sign-in of an engine account from the assistant: the engine's login command runs in a
// hidden tmux terminal; Noyau reads its screen to show the link and the code, and forwards the pasted code.
// Noyau never reads the credentials on this screen: the engine writes them in its own folder, and Claude's long-lived token
// stays inside claude-token-login.js, which seals it.
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmuxClientEnv } from "./agent-env.js";

const execFileAsync = promisify(execFile);
const LOGIN_TIMEOUT_MS = 15 * 60_000;
const AUTO_RETRIES = 1;
const RETRY_DELAY_MS = 3000;
const CONNECTED_CHECK_MS = 3000;
const EXIT_MARK = "__NOYAU_LOGIN_EXIT__";
const ACTIVE = new Set(["starting", "waiting", "retrying"]);
// Pasted code (Claude: base64url with "#") or typed: nothing that could become a shell command.
const CODE = /^[\w\-#.~:/=+@]{4,500}$/;
const KEYS = new Set(["Enter", "Up", "Down"]);

const stripAnsi = (text) => String(text || "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r/g, "");

/** Sign-in link, one-time code and input prompt, read from the terminal screen. */
export function readLoginScreen(raw) {
  const text = stripAnsi(raw);
  const body = text.split(EXIT_MARK)[0];
  const lines = body.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim());
  const urls = body.match(/https:\/\/[^\s"'<>]+/g) || [];
  // The last link shown belongs to the current prompt (a new attempt shows everything again).
  const url = urls.length ? urls[urls.length - 1].replace(/[.,;)]+$/, "") : null;
  const userCode = (body.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b/g) || []).pop() || null;
  const needsCode = /paste (?:the )?(?:authori[sz]ation )?code|enter (?:the )?(?:authori[sz]ation )?code[^\n]*:\s*$|code here/i.test(lines.slice(-3).join("\n"));
  const exit = text.match(new RegExp(`${EXIT_MARK}(\\d+)`));
  return { url, userCode, needsCode, lines: lines.slice(-12).map((line) => line.slice(0, 200)), exitCode: exit ? Number(exit[1]) : null };
}

/** Cause of a failure, as a category the interface translates; "transient" allows an automatic retry. */
export function loginFailure(raw, exitCode) {
  const text = stripAnsi(raw).split(EXIT_MARK)[0];
  const tail = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const detail = (tail.filter((line) => !/^https?:\/\//.test(line)).pop() || "").replace(/https?:\/\/\S+/g, "…").slice(0, 160);
  if (exitCode === 127 || /command not found|: not found|ENOENT/i.test(text)) return { kind: "missing", transient: false, detail };
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|getaddrinfo|fetch failed|error sending request|dns error|tunnel|proxy|network|unable to connect|could not connect|connection (?:refused|reset)/i.test(text)) return { kind: "network", transient: true, detail };
  if (/expired|timed? ?out/i.test(text)) return { kind: "expired", transient: false, detail };
  if (/invalid[_ ](?:code|grant)|access[_ ]denied|denied|unauthori[sz]ed|cancel/i.test(text)) return { kind: "refused", transient: false, detail };
  return { kind: "unknown", transient: true, detail };
}

const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

export class LoginJobs {
  constructor({ tmux = "tmux", socket = "noyau-setup-login", run = execFileAsync, now = Date.now, timeoutMs = LOGIN_TIMEOUT_MS, retryDelayMs = RETRY_DELAY_MS } = {}) {
    Object.assign(this, { tmux, socket, run, now, timeoutMs, retryDelayMs });
    this.jobs = new Map();
    // Called once per finished sign-in, with { engine, account }.
    this.onConnected = null;
  }

  key(engine, account) { return `${engine}:${account}`; }

  tmuxRun(args) {
    // The login server starts from this client: it gets the agent allowlist, never Noyau's own environment.
    return this.run(this.tmux, ["-L", this.socket, ...args], { timeout: 10_000, maxBuffer: 1024 * 1024, env: tmuxClientEnv() });
  }

  /** Starts (or restarts) the sign-in; `connected` tells whether the account is signed in, `command` is the shell line. */
  async start({ engine, account, command, connected, attempt = 1 }) {
    const key = this.key(engine, account);
    await this.stop(key);
    const session = `login-${crypto.randomBytes(6).toString("hex")}`;
    // When reconnecting an account that already has a valid/duplicate token on disk, wait for the new login command to exit before declaring success.
    const waitForExit = await Promise.resolve(connected()).catch(() => false);
    const job = { engine, account, command, connected, attempt, session, waitForExit: Boolean(waitForExit), state: "starting", startedAt: this.now(), checkedAt: 0, url: null, userCode: null, needsCode: false, lines: [], error: null, retryAt: null };
    this.jobs.set(key, job);
    // The terminal stays open after the command: its exit code and last messages stay readable.
    const shell = `${command}; printf '\\n${EXIT_MARK}%s\\n' "$?"; exec sleep 3600`;
    try { await this.tmuxRun(["new-session", "-d", "-s", session, "-x", "200", "-y", "50", `sh -c ${quote(shell)}`]); }
    catch { Object.assign(job, { state: "failed", error: { kind: "terminal", transient: false, detail: "" } }); }
    return this.view(key);
  }

  async stop(key) {
    const job = this.jobs.get(key);
    if (!job) return;
    if (job.session) await this.tmuxRun(["kill-session", "-t", job.session]).catch(() => {});
    job.session = null;
  }

  async cancel(engine, account) {
    const key = this.key(engine, account);
    await this.stop(key);
    this.jobs.delete(key);
  }

  async fail(job, raw, exitCode) {
    const error = loginFailure(raw, exitCode);
    await this.stop(this.key(job.engine, job.account));
    if (error.transient && job.attempt <= AUTO_RETRIES) Object.assign(job, { state: "retrying", error, retryAt: this.now() + this.retryDelayMs });
    else Object.assign(job, { state: "failed", error, retryAt: null });
  }

  /** Current state; each read moves the sign-in forward (screen, exit, account signed in, retry). */
  async view(key) {
    const job = this.jobs.get(key);
    if (!job) return null;
    if (job.state === "retrying" && this.now() >= job.retryAt) {
      return this.start({ engine: job.engine, account: job.account, command: job.command, connected: job.connected, attempt: job.attempt + 1 });
    }
    if (job.state === "starting" || job.state === "waiting") await this.advance(job);
    return this.publicView(job);
  }

  async advance(job) {
    const key = this.key(job.engine, job.account);
    if (this.now() - job.startedAt > this.timeoutMs) {
      await this.stop(key);
      Object.assign(job, { state: "failed", error: { kind: "timeout", transient: false, detail: "" } });
      return;
    }
    let raw = "";
    try { raw = String((await this.tmuxRun(["capture-pane", "-p", "-J", "-S", "-200", "-t", job.session])).stdout || ""); }
    catch { raw = null; }
    const screen = raw === null ? null : readLoginScreen(raw);
    if (screen) Object.assign(job, { url: screen.url, userCode: screen.userCode, needsCode: screen.needsCode, lines: screen.lines });
    if (screen) logSetupToken(job);
    const ended = raw === null || screen.exitCode !== null;
    // Signed in: when reconnecting an already-connected account, wait until the login command exits cleanly; otherwise check at exit or every 3 s.
    const mayCheckConnected = job.waitForExit ? (ended && (screen?.exitCode === 0 || raw === null)) : (ended || this.now() - job.checkedAt >= CONNECTED_CHECK_MS);
    if (mayCheckConnected) {
      job.checkedAt = this.now();
      if (await Promise.resolve(job.connected()).catch(() => false)) {
        await this.stop(key);
        Object.assign(job, { state: "connected", error: null, needsCode: false });
        this.onConnected?.({ engine: job.engine, account: job.account });
        return;
      }
    }
    if (ended) return this.fail(job, raw || "", screen?.exitCode ?? null);
    if (screen && (screen.url || screen.lines.length)) job.state = "waiting";
  }

  publicView(job) {
    return {
      engine: job.engine, account: job.account, state: job.state, attempt: job.attempt, startedAt: job.startedAt,
      url: job.url, userCode: job.userCode, needsCode: job.needsCode, lines: job.lines,
      error: job.error, retryInMs: job.state === "retrying" ? Math.max(0, job.retryAt - this.now()) : null,
    };
  }

  /** Pasted code or key (Enter, arrows) sent to the sign-in terminal. */
  async input(engine, account, { code, key } = {}) {
    const job = this.jobs.get(this.key(engine, account));
    if (!job?.session || !ACTIVE.has(job.state)) throw Object.assign(new Error("No sign-in is in progress for this account."), { statusCode: 409 });
    if (key !== undefined) {
      if (!KEYS.has(key)) throw Object.assign(new Error("Key not allowed."), { statusCode: 400 });
      await this.tmuxRun(["send-keys", "-t", job.session, key]);
    } else {
      const clean = String(code || "").trim();
      if (!CODE.test(clean)) throw Object.assign(new Error("Invalid code. Paste it exactly as shown."), { statusCode: 400 });
      await this.tmuxRun(["send-keys", "-t", job.session, "-l", "--", clean]);
      await this.tmuxRun(["send-keys", "-t", job.session, "Enter"]);
    }
    job.checkedAt = 0;
    return this.view(this.key(engine, account));
  }

  async stopAll() { await Promise.all([...this.jobs.keys()].map((key) => this.stop(key))); }
}

// How the long-lived Claude sign-in ended, once per attempt; the line holds no secret.
function logSetupToken(job) {
  if (job.engine !== "claude" || job.setupLogged) return;
  const line = job.lines.find((item) => item.startsWith("[claude.setup-token] "));
  if (!line) return;
  job.setupLogged = true;
  console.info("[claude.setup-token]", job.account, line.endsWith(" saved") ? "saved" : "failed; using auth login");
}
