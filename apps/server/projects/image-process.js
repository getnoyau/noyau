// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Decodes and draws images nobody checked, in processes of their own: a file that takes too long or too much memory
// ends its process, and Noyau goes on. Images reach it as bytes, so it never opens a path.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const CHILD_FILE = fileURLToPath(new URL("./image-process-child.js", import.meta.url));
const HEAP_MB = 128;

/** @typedef {import("node:child_process").ChildProcess & { idle?: NodeJS.Timeout }} Child */

/** The image went over a limit: code "image-limit". */
const overLimit = () => Object.assign(new Error("This image takes too long or too much memory to be read."), { code: "image-limit" });

/** @param {{ processes?: number, sizeMs?: number, drawMs?: number, memoryMb?: number, idleMs?: number }} [limits] */
export function createImageProcess({ processes = 2, sizeMs = 2000, drawMs = 8000, memoryMb = 600, idleMs = 10_000 } = {}) {
  /** @type {Child[]} */
  const free = [];
  /** @type {(() => void)[]} */
  const waiting = [];
  let running = 0;

  function forget(/** @type {Child} */ child) {
    const at = free.indexOf(child);
    if (at >= 0) free.splice(at, 1);
  }

  function start() {
    // HOME finds the fonts of an SVG; nothing else of the environment is passed.
    const env = { NOYAU_IMAGE_MEMORY_MB: String(memoryMb), ...(process.env.HOME ? { HOME: process.env.HOME } : {}), ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
    /** @type {Child} */
    const child = fork(CHILD_FILE, [], { env, execArgv: [`--max-old-space-size=${HEAP_MB}`, "--no-warnings"], serialization: "advanced", stdio: "ignore" });
    child.on("exit", () => { clearTimeout(child.idle); forget(child); });
    child.on("error", () => {});
    // Only a job under way keeps Noyau open, by its timer.
    child.unref();
    child.channel?.unref();
    return child;
  }

  /** @param {Child} child @param {object} job @param {number} timeMs @returns {Promise<any>} */
  function ask(child, job, timeMs) {
    return new Promise((resolve, reject) => {
      const settle = () => { clearTimeout(timer); child.off("message", answered); child.off("exit", stopped); child.off("error", stopped); };
      const stopped = () => { settle(); child.kill("SIGKILL"); reject(overLimit()); };
      const answered = (/** @type {any} */ answer) => {
        settle();
        free.push(child);
        child.idle = setTimeout(() => { forget(child); child.kill("SIGKILL"); }, idleMs).unref();
        resolve(answer);
      };
      const timer = setTimeout(stopped, timeMs);
      child.on("message", answered);
      child.on("exit", stopped);
      child.on("error", stopped);
      child.send(job, (error) => { if (error) stopped(); });
    });
  }

  /** @param {object} job @param {number} timeMs */
  async function run(job, timeMs) {
    if (running >= processes) await new Promise((resolve) => { waiting.push(() => resolve(null)); });
    else running += 1;
    try {
      let child = free.pop();
      while (child && !child.connected) child = free.pop();
      clearTimeout(child?.idle);
      return await ask(child || start(), job, timeMs);
    } finally {
      const next = waiting.shift();
      if (next) next(); else running -= 1;
    }
  }

  return {
    /** Its size as shown, or null when it cannot be decoded. @param {Buffer} bytes @param {number} [timeMs] @returns {Promise<{ width: number, height: number } | null>} */
    size: (bytes, timeMs = sizeMs) => run({ kind: "size", bytes }, Math.min(timeMs, sizeMs)),
    /**
     * The image as WebP within a square, or null when it cannot be decoded; no data when it stays over maxBytes.
     * @param {Buffer} bytes @param {{ side: number, vector: boolean, maxBytes: number }} options
     * @returns {Promise<{ width: number, height: number, data: string } | { data: null } | null>}
     */
    draw: (bytes, options) => run({ kind: "draw", bytes, ...options }, drawMs),
  };
}
