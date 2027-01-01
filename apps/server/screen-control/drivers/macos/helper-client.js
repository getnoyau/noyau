// SPDX-License-Identifier: AGPL-3.0-only
// Talks to the Swift helper: JSON lines in, a JSON line out per request, followed by raw bytes when it says "bytes".
// Over the socket of the installed app, or with a helper started as a child (development and tests).
import net from "node:net";
import { spawn } from "node:child_process";

const REQUEST_TIMEOUT_MS = 20_000;
const NEWLINE = 10;

export class HelperClient {
  constructor({ command = null, args = [], env = process.env, socketPath = null, onEvent = () => {} }) {
    this.onEvent = onEvent;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.waiting = null; // { reply, need, chunks, length } while a reply's raw bytes are still arriving
    this.isClosed = false;
    this.ready = new Promise((resolve, reject) => { this.onReady = resolve; this.onFailed = reject; });
    // A failure nobody waits on yet is told to the next request.
    this.ready.catch(() => {});
    if (socketPath) this.connect(socketPath);
    else this.start(command, args, env);
  }

  connect(socketPath) {
    const socket = net.connect(socketPath);
    socket.on("data", (chunk) => this.feed(chunk));
    socket.on("error", (error) => this.fail(Object.assign(new Error(`The macOS screen helper could not be reached: ${error.message}`), { code: error.code })));
    this.exited = new Promise((resolve) => { socket.once("close", () => { this.fail(new Error("The macOS screen helper stopped.")); resolve(); }); });
    this.write = (line) => socket.write(line);
    this.stop = () => socket.destroy();
  }

  start(command, args, env) {
    const child = spawn(command, args, { env, stdio: ["pipe", "pipe", "inherit"] });
    child.stdout.on("data", (chunk) => this.feed(chunk));
    child.stdin.on("error", () => {});
    this.exited = new Promise((resolve) => { child.once("exit", (code) => { this.fail(new Error(`The macOS screen helper stopped (${code}).`)); resolve(code); }); });
    child.once("error", (error) => this.fail(new Error(`The macOS screen helper could not start: ${error.message}`)));
    this.write = (line) => child.stdin.write(line);
    this.stop = () => child.kill();
  }

  feed(chunk) {
    // The bytes of a picture come in thousands of chunks: kept apart and joined once, never copied again for each one.
    if (this.waiting) {
      const { waiting } = this;
      waiting.chunks.push(chunk);
      waiting.length += chunk.length;
      if (waiting.length < waiting.need) return;
      const joined = Buffer.concat(waiting.chunks);
      this.waiting = null;
      this.settle(waiting.reply, joined.subarray(0, waiting.need));
      this.buffer = joined.subarray(waiting.need);
    } else this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const end = this.buffer.indexOf(NEWLINE);
      if (end < 0) return;
      const line = this.buffer.subarray(0, end).toString("utf8");
      this.buffer = this.buffer.subarray(end + 1);
      let reply;
      try { reply = JSON.parse(line); } catch { continue; }
      if (reply.event === "ready") this.onReady(reply);
      else if (reply.event === "refused") this.fail(Object.assign(new Error(`The macOS screen helper refused: ${reply.reason}`), { code: "refused" }));
      // An event may carry bytes too: a picture of the screen being watched.
      else if (reply.bytes > 0) {
        if (this.buffer.length < reply.bytes) {
          this.waiting = { reply, need: reply.bytes, chunks: [this.buffer], length: this.buffer.length };
          this.buffer = Buffer.alloc(0);
          return;
        }
        this.settle(reply, this.buffer.subarray(0, reply.bytes));
        this.buffer = this.buffer.subarray(reply.bytes);
      }
      else this.settle(reply, null);
    }
  }

  settle(reply, bytes) {
    if (reply.event) return this.onEvent(bytes ? { ...reply, data: Buffer.from(bytes) } : reply);
    const entry = this.pending.get(reply.id);
    if (!entry) return;
    this.pending.delete(reply.id);
    clearTimeout(entry.timer);
    if (reply.ok) entry.resolve({ result: reply.result, bytes: bytes ? Buffer.from(bytes) : null });
    else entry.reject(Object.assign(new Error(reply.error || "The macOS screen helper failed."), { code: reply.code, ...(["consent", "consent-password"].includes(reply.code) ? { statusCode: 409, isForAgent: true } : {}) }));
  }

  fail(error) {
    this.onFailed(error);
    this.isClosed = true;
    for (const [id, entry] of this.pending) { clearTimeout(entry.timer); entry.reject(error); this.pending.delete(id); }
  }

  // -> { result, bytes }
  request(cmd, fields = {}) {
    if (this.isClosed) return Promise.reject(new Error("The macOS screen helper is not running."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`The macOS screen helper did not answer "${cmd}".`)); }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.write(`${JSON.stringify({ id, cmd, ...fields })}\n`);
    });
  }

  close() {
    this.isClosed = true;
    this.stop();
  }
}
