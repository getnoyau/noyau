// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Commands Noyau runs inside project folders (git, project scripts, previews, worktree setup). By default they run as
// Noyau, as before. With the isolated agent user they go through agent-runner.mjs and run as that user: a project folder
// is writable by agents, so its git hooks, fsmonitor, filters or npm scripts must never run with Noyau's rights.
import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import net from "node:net";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { agentEnvironment } from "./agent-env.js";
import { sandboxCommand } from "./project-sandbox.js";

const PROTOCOL = 1;
const execFileAsync = promisify(execFile);
const NEVER_EXPLICIT = /^(NOYAU_(TOKEN|ACCESS_TOKEN|TLS_KEY|ENABLE_BANKING_PRIVATE_KEY|FCM_SERVICE_ACCOUNT|APNS_KEY_FILE)|LD_|DYLD_|NODE_OPTIONS$)/;

const NOYAU_SECRET = /^NOYAU_(TOKEN|ACCESS_TOKEN|TLS_KEY|ENABLE_BANKING_PRIVATE_KEY|FCM_SERVICE_ACCOUNT|APNS_KEY_FILE)$/;

let runnerSocket = null;
let sandbox = null;

/**
 * Called at startup: a runner socket switches every project command to the agent user; otherwise `sandbox`
 * ({ bwrap, policyFor, dataDir, home }) runs commands of untrusted projects under bubblewrap.
 */
export function configureProjectExec({ socket = null, sandbox: next = null } = {}) {
  runnerSocket = socket || null;
  sandbox = next || null;
}

// The runner already drops Noyau's rights; bwrap is the fallback when Noyau runs project commands itself.
function local(file, args, options) {
  const command = sandbox ? sandboxCommand(file, args || [], options, sandbox) : { file, args, options, sandboxed: false };
  return { ...command, options: { ...command.options, env: projectEnv(command.options.env, { sandboxed: command.sandboxed }) } };
}

/**
 * Environment of a project command run by Noyau itself. What the caller set on purpose always goes through; of what is merely
 * inherited, a sandboxed command keeps the allowlist and a trusted one loses Noyau's own secrets.
 */
export function projectEnv(env, { sandboxed = false, source = process.env } = {}) {
  const allowed = sandboxed ? agentEnvironment(source, { isolated: true, engineKeys: false }) : null;
  const inherits = (key) => (allowed ? key in allowed : !NOYAU_SECRET.test(key));
  return Object.fromEntries(Object.entries(env || source).filter(([key, value]) => value !== undefined && (source[key] !== value || inherits(key))));
}

export const projectExecIsolated = () => Boolean(runnerSocket);

/**
 * Environment sent to the runner. Callers pass `{ ...process.env, ...extra }`: only the allowlist and the variables they set
 * themselves (a value Noyau's own environment does not have) go through, so Noyau's secrets never reach the agent user.
 */
export function runnerEnv(env, source = process.env) {
  const out = agentEnvironment(source, { isolated: true });
  delete out.HOME;
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined || value === null || NEVER_EXPLICIT.test(key)) continue;
    if (source[key] !== value || key in out) out[key] = String(value);
  }
  delete out.HOME; delete out.USER; delete out.LOGNAME;
  return out;
}

function connect(socket, request) {
  const client = net.createConnection(socket);
  client.setNoDelay?.(true);
  client.write(`${JSON.stringify({ v: PROTOCOL, ...request })}\n`);
  return client;
}

// Newline-delimited JSON frames from the runner.
function frames(client, onFrame) {
  let buffer = "";
  client.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      try { onFrame(JSON.parse(line)); } catch { /* malformed frame: ignored */ }
    }
  });
}

/** One request/answer exchange (ping, tmux): resolves with the first frame. */
export function runnerCall(socket, request, { timeout = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const client = connect(socket, request);
    const timer = setTimeout(() => { client.destroy(); reject(new Error("Agent executor did not respond.")); }, timeout);
    frames(client, (frame) => { clearTimeout(timer); client.end(); if (frame.t === "error") reject(new Error(frame.message || "Agent executor error.")); else resolve(frame); });
    client.on("error", (error) => { clearTimeout(timer); reject(error); });
  });
}

/** child_process.spawn look-alike over the runner: stdout/stderr streams, kill(), exit/close/error events. */
/** @returns {any} */
export function runnerSpawn(socket, file, args = [], options = {}) {
  const child = /** @type {any} */ (new EventEmitter());
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = null;
  child.pid = undefined;
  child.exitCode = null;
  child.signalCode = null;
  let done = false;
  const client = connect(socket, { op: "exec", file, args: args.map(String), cwd: options.cwd, env: runnerEnv(options.env), ...(options.input !== undefined ? { input: Buffer.from(options.input).toString("base64") } : {}) });
  const finish = (code, signal) => {
    if (done) return;
    done = true;
    Object.assign(child, { exitCode: code, signalCode: signal });
    child.stdout.end(); child.stderr.end();
    child.emit("exit", code, signal);
    setImmediate(() => child.emit("close", code, signal));
  };
  frames(client, (frame) => {
    if (frame.t === "pid") { child.pid = frame.pid; child.emit("spawn"); }
    else if (frame.t === "o") child.stdout.write(Buffer.from(frame.d, "base64"));
    else if (frame.t === "e") child.stderr.write(Buffer.from(frame.d, "base64"));
    else if (frame.t === "exit") {
      if (frame.error && !done) { done = true; child.stdout.end(); child.stderr.end(); child.emit("error", Object.assign(new Error(`spawn ${file} ${frame.error}`), { code: frame.error, path: file })); return; }
      finish(frame.code, frame.signal);
    }
  });
  client.on("error", (/** @type {NodeJS.ErrnoException} */ error) => { if (!done) { done = true; child.stdout.end(); child.stderr.end(); child.emit("error", Object.assign(new Error(`Agent executor unreachable: ${error.code || error.message}`), { code: error.code })); } });
  client.on("close", () => { if (!done) finish(null, "SIGKILL"); });
  child.kill = (signal = "SIGTERM") => { if (done) return false; client.write(`${JSON.stringify({ t: "kill", signal })}\n`); return true; };
  // Drops the connection: the runner then stops the command, as when Noyau exits.
  child.disconnect = () => { client.destroy(); };
  child.unref = () => { client.unref(); };
  child.ref = () => { client.ref(); };
  return child;
}

/** promisify(execFile) look-alike over the runner: same { stdout, stderr } result and error fields. */
export function runnerExecFile(socket, file, args = [], options = {}) {
  const { timeout = 0, maxBuffer = 1024 * 1024, encoding = "utf8" } = options;
  return new Promise((resolve, reject) => {
    const child = runnerSpawn(socket, file, args, options);
    const out = []; const err = []; let size = 0; let failure = null; let killed = false;
    const text = (chunks) => (encoding === "buffer" ? Buffer.concat(chunks) : Buffer.concat(chunks).toString(encoding));
    const collect = (list) => (chunk) => {
      size += chunk.length;
      if (size > maxBuffer && !failure) {
        failure = Object.assign(new RangeError(`${list === out ? "stdout" : "stderr"} maxBuffer length exceeded`), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
        list.push(chunk.subarray(0, Math.max(0, chunk.length - (size - maxBuffer))));
        killed = true; child.kill("SIGTERM");
        return;
      }
      if (!failure) list.push(chunk);
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    const timer = timeout > 0 ? setTimeout(() => { killed = true; child.kill(options.killSignal || "SIGTERM"); }, timeout) : null;
    child.on("error", (error) => { clearTimeout(timer); reject(Object.assign(error, { stdout: text(out), stderr: text(err) })); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const stdout = text(out); const stderr = text(err);
      if (failure) return reject(Object.assign(failure, { stdout, stderr }));
      if (code === 0) return resolve({ stdout, stderr });
      reject(Object.assign(new Error(`Command failed: ${file}\n${String(stderr).slice(0, 2000)}`), { code, signal, killed, stdout, stderr, cmd: file }));
    });
  });
}

/** The { file, args } to launch by other means (a systemd unit) for a command acting in `cwd`: sandboxed when the project is not trusted. */
export function projectCommand(file, args, { cwd }) {
  const command = local(file, args, { cwd });
  return { file: command.file, args: command.args, sandboxed: command.sandboxed === true };
}

/** execFile for project folders: as Noyau by default, as the agent user when isolation is on. */
export function projectExecFile(file, args, options = {}) {
  if (runnerSocket) return runnerExecFile(runnerSocket, file, args, options);
  const command = local(file, args, options);
  return execFileAsync(command.file, command.args, command.options);
}

/** spawn for project folders (dev servers, previews, setup scripts). `detached` and `stdio` are runner-managed. */
export function projectSpawn(file, args, options = {}) {
  if (runnerSocket) return runnerSpawn(runnerSocket, file, args, options);
  const command = local(file, args, options);
  return spawn(command.file, command.args, command.options);
}
