// SPDX-License-Identifier: AGPL-3.0-only
// Every command the server runs in a folder a member controls (git, npm, scripts, modules) goes through its sandbox.
// Otherwise a .git/config, package.json or noyau.json written by a member's agent would run outside bwrap, with Noyau's rights.
// Imported first by index.js: later modules (promisify(execFile) at load) receive the guarded functions.
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { ExecOffload } from "./exec-offload.js";
import { canonicalPath } from "./real-path.js";

let policy = null;
// policy(dir, command) → null (host) or { command: [...], env?: {} } (wrapped command).
export function setHostExecPolicy(fn) { policy = fn; }

// Only these host variables follow the command; so do those the caller adds (PORT, NOYAU_SCRIPT_ID…).
const SAFE_ENV = new Set(["PATH", "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "LC_MESSAGES", "TERM", "COLORTERM", "TZ", "USER", "LOGNAME", "SHELL", "NODE_ENV", "FORCE_COLOR", "NO_COLOR", "CI"]);

// Flags that move a tool to another directory (git, make, tar, npm, pnpm, yarn, bun, cargo, deno, docker…), whatever the tool.
const SHORT_DIR_FLAGS = new Set(["-C"]);
const LONG_DIR_FLAGS = new Set(["--cwd", "--prefix", "--git-dir", "--work-tree", "--dir", "--directory", "--root", "--workdir", "--working-directory", "--cd", "--chdir", "--project", "--manifest-path"]);
const DIR_ENV = ["GIT_DIR", "GIT_WORK_TREE", "npm_config_prefix"];
const SHELLS = new Set(["sh", "bash", "dash", "zsh"]);

// Every directory the command may act in: its cwd, then each `-C dir`, `-Cdir`, `--flag dir`, `--flag=dir` and GIT_DIR-like variable, symlinks resolved.
export function targetDirs(file, args = [], options = {}) {
  const base = options?.cwd ? String(options.cwd) : process.cwd();
  const found = [];
  if (options?.cwd) found.push(String(options.cwd));
  const list = path.basename(String(file)) === "bwrap" ? [] : args.map(String);
  // `sh -c "cd x && git -C y …"` (child_process.exec): the script words are scanned too, plus `cd dir`.
  const script = SHELLS.has(path.basename(String(file))) ? list[list.indexOf("-c") + 1] : null;
  if (list.includes("-c") && script) {
    const words = script.split(/[\s;&|()]+/).map((word) => word.replace(/^["']|["']$/g, "")).filter(Boolean);
    words.forEach((word, index) => { if ((word === "cd" || word === "pushd") && words[index + 1]) found.push(words[index + 1]); });
    list.push(...words);
  }
  for (let index = 0; index < list.length; index += 1) {
    const value = list[index];
    // What follows bwrap is already sandboxed (tmux / systemd-run launching an agent): its --chdir is not a host directory.
    if (path.basename(value) === "bwrap") break;
    const eq = value.indexOf("=");
    const name = value.startsWith("--") && eq > 0 ? value.slice(0, eq) : value;
    if (LONG_DIR_FLAGS.has(name)) {
      const dir = eq > 0 && value.startsWith("--") ? value.slice(eq + 1) : list[index + 1];
      if (dir) found.push(dir);
      continue;
    }
    if (SHORT_DIR_FLAGS.has(value)) { if (list[index + 1]) found.push(list[index + 1]); continue; }
    const short = [...SHORT_DIR_FLAGS].find((flag) => value.startsWith(flag) && value.length > flag.length);
    if (short) found.push(value.slice(short.length).replace(/^=/, ""));
  }
  const env = options?.env || {};
  for (const key of DIR_ENV) if (env[key] && env[key] !== process.env[key]) found.push(String(env[key]));
  return [...new Set(found.filter(Boolean).map((dir) => canonicalPath(path.resolve(base, dir))))];
}

export function guardCommand(file, args = [], options = {}) {
  if (!policy) return null;
  const command = [String(file), ...args.map(String)];
  let wrapped = null;
  for (const dir of targetDirs(file, args, options)) {
    wrapped = policy(dir, command);
    if (wrapped) break;
  }
  if (!wrapped) return null;
  const base = options?.env || process.env;
  const env = Object.fromEntries(Object.entries(base).filter(([key, value]) => SAFE_ENV.has(key) || process.env[key] !== value));
  return [wrapped.command[0], wrapped.command.slice(1), { ...options, env: { ...env, ...(wrapped.env || {}) } }];
}

// (file, args?, options?, callback?) comme child_process.
function normalize(rest) {
  const list = [...rest];
  let args = [];
  if (Array.isArray(list[0])) args = list.shift();
  else if (list[0] == null && list.length > 1) list.shift();
  let options;
  if (list[0] && typeof list[0] === "object") options = list.shift();
  else if (list[0] == null && list.length > 1) list.shift();
  return { args, options, tail: list };
}

const original = {
  execFile: childProcess.execFile,
  execFileSync: childProcess.execFileSync,
  spawn: childProcess.spawn,
  spawnSync: childProcess.spawnSync,
  exec: childProcess.exec,
};
const directExecFileAsync = original.execFile[promisify.custom] || promisify(original.execFile);
const offload = new ExecOffload();
// After the guard: the helper receives the command already wrapped by the sandbox.
const originalExecFileAsync = (file, ...rest) => {
  const { args, options } = normalize(rest);
  return offload.accepts(file, args, options) ? offload.run(file, args, options) : directExecFileAsync(file, ...rest);
};

function guarded(name) {
  return function guardedCall(file, ...rest) {
    const { args, options, tail } = normalize(rest);
    const call = guardCommand(file, args, options || {});
    return call ? original[name].call(childProcess, ...call, ...tail) : original[name].call(childProcess, file, ...rest);
  };
}

childProcess.execFile = guarded("execFile");
childProcess.execFile[promisify.custom] = (file, ...rest) => {
  const { args, options } = normalize(rest);
  const call = guardCommand(file, args, options || {});
  return call ? originalExecFileAsync(...call) : originalExecFileAsync(file, ...rest);
};
childProcess.execFileSync = guarded("execFileSync");
childProcess.spawn = guarded("spawn");
childProcess.spawnSync = guarded("spawnSync");
childProcess.exec = function guardedExec(command, ...rest) {
  const options = rest[0] && typeof rest[0] === "object" ? rest[0] : {};
  const call = guardCommand("/bin/sh", ["-c", String(command)], options);
  if (!call) return original.exec.call(childProcess, command, ...rest);
  const callback = rest.find((item) => typeof item === "function");
  return original.execFile.call(childProcess, ...call, ...(callback ? [callback] : []));
};
syncBuiltinESMExports();
