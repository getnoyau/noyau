// SPDX-License-Identifier: AGPL-3.0-only
// Runs the server's short commands (tmux, git, systemctl…) from a small helper process instead of forking the server itself.
// On Linux libuv forks, and fork copies the page tables: the event loop stops about 33 ms per command once the server holds
// 1 GB (0.8 ms at 55 MB), and the server starts several commands a second.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const HELPER = fileURLToPath(new URL("./exec-helper.mjs", import.meta.url));
// Anything else (signal, stdio, input…) ties the command to this process and stays here.
const FORWARDED_OPTIONS = new Set(["cwd", "env", "timeout", "maxBuffer", "encoding", "killSignal", "windowsHide", "shell", "uid", "gid"]);
const MAX_LOST_HELPERS = 3;

function rebuildError({ name, message, stack, fields }, stdout, stderr) {
  const error = name === "RangeError" ? new RangeError(message) : name === "TypeError" ? new TypeError(message) : new Error(message);
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) error[key] = value;
  return Object.assign(error, { stack, stdout, stderr });
}

export class ExecOffload {
  constructor({ startHelper = () => fork(HELPER, [], { serialization: "advanced", execArgv: ["--max-semi-space-size=1"], env: { UV_THREADPOOL_SIZE: "1" }, stdio: ["ignore", "ignore", "ignore", "ipc"] }), isEnabled = process.platform === "linux" && process.env.NOYAU_EXEC_HELPER !== "0" } = {}) {
    this.startHelper = startHelper;
    this.isEnabled = isEnabled;
    this.helper = null;
    this.pending = new Map();
    this.nextId = 1;
    this.lostHelpers = 0;
  }

  accepts(file, args, options = {}) {
    return this.isEnabled && this.lostHelpers < MAX_LOST_HELPERS && typeof file === "string" && Array.isArray(args)
      && Object.entries(options || {}).every(([key, value]) => value === undefined || (FORWARDED_OPTIONS.has(key) && typeof value !== "function"));
  }

  // Same contract as promisify(execFile): { stdout, stderr }, or the same error with its output attached.
  run(file, args = [], options = {}) {
    return new Promise((resolve, reject) => {
      const helper = this.helper || this.start();
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      // Only a waiting command keeps the server's process alive, like a child of its own would.
      if (this.pending.size === 1) { helper.ref(); helper.channel?.ref(); }
      const settings = { ...options, cwd: options?.cwd ? String(options.cwd instanceof URL ? fileURLToPath(options.cwd) : options.cwd) : process.cwd(), env: { ...(options?.env || process.env) } };
      helper.send({ id, file, args: args.map(String), options: settings }, (error) => { if (error) this.settle(id, () => reject(error)); });
    });
  }

  start() {
    const helper = this.startHelper();
    this.helper = helper;
    helper.on("message", ({ id, stdout, stderr, error }) => {
      const call = this.pending.get(id);
      if (call) this.settle(id, () => (error ? call.reject(rebuildError(error, stdout, stderr)) : call.resolve({ stdout, stderr })));
    });
    const lost = () => {
      if (this.helper !== helper) return;
      this.helper = null;
      this.lostHelpers += 1;
      // Never run twice: a lost command may already have acted.
      for (const [id, call] of [...this.pending]) this.settle(id, () => call.reject(Object.assign(new Error("The command helper stopped before answering."), { code: "EXEC_HELPER_LOST", stdout: "", stderr: "" })));
    };
    helper.once("exit", lost);
    helper.once("error", lost);
    helper.unref();
    helper.channel?.unref();
    return helper;
  }

  settle(id, finish) {
    if (!this.pending.delete(id)) return;
    if (!this.pending.size && this.helper) { this.helper.unref(); this.helper.channel?.unref(); }
    finish();
  }

  stop() { const { helper } = this; this.helper = null; if (helper?.connected) helper.disconnect(); }
}
