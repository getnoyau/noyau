#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Runs as the isolated agent user (noyau-agent.service). It keeps the agents' tmux server up and runs, as that user, the
// commands Noyau would otherwise run as itself inside project folders (git, project scripts, previews): those folders are
// writable by agents, so their hooks, fsmonitor, filters and npm scripts must never execute with Noyau's rights.
// Only Node built-ins: this file is read by another Unix user and must not pull Noyau's code or dependencies.
import childProcess, { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { pathToFileURL } from "node:url";

export const PROTOCOL = 1;
const MAX_REQUEST = 4 * 1024 * 1024;
const KILL_GRACE_MS = 5000;
const SIGNALS = new Set(["SIGTERM", "SIGKILL", "SIGINT", "SIGHUP", "SIGQUIT", "SIGUSR1", "SIGUSR2"]);

export function parseArgs(argv) {
  const options = { tmux: "tmux", checkMs: 15_000, share: [] };
  for (let index = 0; index < argv.length; index += 2) {
    const [flag, value] = [argv[index], argv[index + 1]];
    if (flag === "--socket") options.socket = value;
    else if (flag === "--share") { if (!String(value || "").startsWith("/")) throw new Error("--share needs an absolute path"); options.share.push(value); }
    else if (flag === "--tmux-socket") options.tmuxSocket = value;
    else if (flag === "--noyau-user") options.noyauUser = value;
    else if (flag === "--tmux") options.tmux = value;
    else if (flag === "--path") options.path = value;
    else throw new Error(`Unknown option ${flag}`);
  }
  if (!options.socket || !options.tmuxSocket || !/^[a-z_][a-z0-9_-]{0,31}$/.test(String(options.noyauUser || ""))) throw new Error("--socket, --tmux-socket and --noyau-user are required");
  return options;
}

// Every request is checked for shape only: whoever can reach the socket already acts as the agent user.
export function validRequest(request) {
  if (!request || typeof request !== "object") return false;
  if (request.op === "ping" || request.op === "tmux") return true;
  if (request.op !== "exec") return false;
  if (typeof request.file !== "string" || !request.file || request.file.includes("\0")) return false;
  if (!Array.isArray(request.args) || !request.args.every((arg) => typeof arg === "string" && !arg.includes("\0"))) return false;
  if (request.cwd !== undefined && (typeof request.cwd !== "string" || !request.cwd.startsWith("/"))) return false;
  if (request.env !== undefined && (typeof request.env !== "object" || Array.isArray(request.env) || !Object.entries(request.env).every(([key, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof value === "string" && !value.includes("\0")))) return false;
  if (request.input !== undefined && typeof request.input !== "string") return false;
  return true;
}

// The child's environment: what Noyau sent, but identity variables always describe the agent user.
export function childEnv(requestEnv = {}, { home = os.homedir(), user = os.userInfo().username, path = process.env.PATH } = {}) {
  return { PATH: path || "/usr/local/bin:/usr/bin:/bin", ...requestEnv, HOME: home, USER: user, LOGNAME: user };
}

const send = (socket, frame) => { if (!socket.destroyed) socket.write(`${JSON.stringify(frame)}\n`); };

function runExec(socket, request, base) {
  let child;
  try {
    child = spawn(request.file, request.args, { cwd: request.cwd || base.home, env: childEnv(request.env, base), detached: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch (error) {
    send(socket, { t: "exit", code: -1, signal: null, error: error.code || "spawn" });
    socket.end();
    return;
  }
  let exited = false;
  const killGroup = (signal) => {
    if (exited || !child.pid) return;
    try { process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* gone */ } }
    if (signal !== "SIGKILL") setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS).unref();
  };
  child.on("error", (error) => { if (!exited) { exited = true; send(socket, { t: "exit", code: -1, signal: null, error: error.code || "spawn" }); socket.end(); } });
  child.on("spawn", () => send(socket, { t: "pid", pid: child.pid }));
  child.stdout.on("data", (chunk) => send(socket, { t: "o", d: chunk.toString("base64") }));
  child.stderr.on("data", (chunk) => send(socket, { t: "e", d: chunk.toString("base64") }));
  child.stdin.on("error", () => {});
  if (request.input) child.stdin.end(Buffer.from(request.input, "base64")); else child.stdin.end();
  child.on("close", (code, signal) => { exited = true; send(socket, { t: "exit", code, signal }); socket.end(); });
  socket.on("message", (frame) => { if (frame.t === "kill") killGroup(SIGNALS.has(frame.signal) ? frame.signal : "SIGTERM"); });
  // Noyau went away (restart, timeout): the command does not outlive its caller.
  socket.on("close", () => killGroup("SIGTERM"));
}

/** Starts the agents' tmux server if needed and lets the Noyau user in (tmux 3.3+ refuses other users by default). */
export async function ensureTmux({ tmux, tmuxSocket, noyauUser, exec = (file, args) => new Promise((resolve, reject) => execFile(file, args, { timeout: 15_000 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr })) : resolve({ stdout, stderr })))) }) {
  const base = [tmux, "-u", "-S", tmuxSocket];
  const running = await exec(base[0], [...base.slice(1), "display-message", "-p", "#{pid}"]).then(() => true, () => false);
  if (!running) await exec(base[0], [...base.slice(1), "start-server", ";", "set-option", "-g", "exit-empty", "off"]);
  await exec(base[0], [...base.slice(1), "server-access", "-a", noyauUser]).catch(() => {});
  // The socket is 0660 at best and owned by this user: a named ACL entry lets Noyau connect without sharing a group.
  await exec("setfacl", ["-m", `u:${noyauUser}:rw`, tmuxSocket]).catch(() => {});
  return running ? "running" : "started";
}

/**
 * Folders both users share (engine account folders) carry a default ACL for both, but a CLI that creates its credentials
 * with an explicit 0600 sets the ACL mask to nothing, hiding them from the other user. For files this process owns, near
 * the top of those folders, the group bits (the mask, under an ACL) are raised back. Only where a default ACL exists:
 * elsewhere group bits would open the file to the owner's group.
 */
export function shareOwnFiles(roots, { uid = process.getuid(), depth = 2, limit = 5000, hasDefaultAcl = defaultAclOf } = {}) {
  let seen = 0; let changed = 0;
  const visit = (dir, level) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (++seen > limit) return;
      if (!entry.isFile() && !entry.isDirectory()) continue;
      const file = `${dir}/${entry.name}`;
      let stat;
      try { stat = fs.lstatSync(file); } catch { continue; }
      if (stat.uid === uid) {
        const wanted = stat.isDirectory() ? 0o070 : 0o060;
        if ((stat.mode & wanted) !== wanted) { try { fs.chmodSync(file, (stat.mode & 0o7777) | wanted); changed += 1; } catch { /* raced */ } }
      }
      if (stat.isDirectory() && level < depth) visit(file, level + 1);
    }
  };
  for (const root of roots) if (hasDefaultAcl(root)) visit(root, 1);
  return changed;
}

function defaultAclOf(dir) {
  // system.posix_acl_default exists only when a default ACL is set; getfacl -d prints nothing otherwise.
  try { return /^default:user:[^:]+:/m.test(String(execFileSyncSafe("getfacl", ["-d", "-p", "--omit-header", dir]))); } catch { return false; }
}

function execFileSyncSafe(file, args) {
  return childProcess.execFileSync(file, args, { timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
}

export function startRunner(options, { log = console.log } = {}) {
  const base = { home: os.homedir(), user: os.userInfo().username, path: options.path || process.env.PATH };
  try { fs.rmSync(options.socket, { force: true }); } catch { /* none */ }
  const server = net.createServer((socket) => {
    let buffer = "";
    let started = false;
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.length > MAX_REQUEST) { socket.destroy(); return; }
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        let frame;
        try { frame = JSON.parse(line); } catch { socket.destroy(); return; }
        if (started) { socket.emit("message", frame); continue; }
        started = true;
        if (!validRequest(frame) || frame.v !== PROTOCOL) { send(socket, { t: "error", message: "bad request" }); socket.end(); return; }
        if (frame.op === "ping") { send(socket, { t: "pong", v: PROTOCOL, uid: process.getuid(), user: base.user, home: base.home }); socket.end(); return; }
        if (frame.op === "tmux") {
          ensureTmux(options).then((state) => send(socket, { t: "tmux", state }), () => send(socket, { t: "error", message: "tmux unavailable" })).finally(() => socket.end());
          return;
        }
        runExec(socket, frame, base);
      }
    });
  });
  const old = process.umask(0o177);
  server.listen(options.socket, () => {
    process.umask(old);
    execFile("setfacl", ["-m", `u:${options.noyauUser}:rw`, options.socket], () => {});
    log(`[agent-runner] listening as ${base.user}`);
  });
  const check = () => {
    if (options.share?.length) shareOwnFiles(options.share);
    return ensureTmux(options).catch((error) => log(`[agent-runner] tmux: ${String(error.stderr || error.message).split("\n")[0]}`));
  };
  if (options.checkMs > 0) {
    void check();
    setInterval(check, options.checkMs).unref();
  }
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  process.umask(0o007);
  startRunner(parseArgs(process.argv.slice(2)));
}
