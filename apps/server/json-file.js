// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { swallow } from "./observability.js";

let inFlight = 0;
let failures = 0;

// For /api/health: JSON writes started but not yet on disk, and failures since boot.
export function jsonWriteStats() { return { inFlight, failures }; }

export class CorruptJsonError extends Error {
  constructor(file, cause, aside = null) {
    super(`Could not read ${path.basename(file)}: ${cause.message}`);
    Object.assign(this, { name: "CorruptJsonError", file, aside, cause });
  }
}

// Text is written to a sibling temp file, flushed, then renamed: a power cut leaves either the old file or the new one, never half of it.
/**
 * @param {string} file
 * @param {string | Uint8Array} text
 * @param {{ mode?: number, dirMode?: number }} [options]
 */
export async function writeFileAtomic(file, text, { mode = 0o600, dirMode } = {}) {
  inFlight += 1;
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true, ...(dirMode ? { mode: dirMode } : {}) });
    const handle = await fs.open(temporary, "w", mode);
    try {
      await handle.writeFile(text);
      await handle.datasync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch (error) {
    failures += 1;
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  } finally {
    inFlight -= 1;
  }
}

/**
 * @param {string} file
 * @param {unknown} value
 * @param {{ space?: number, newline?: boolean, mode?: number, dirMode?: number }} [options]
 */
export function writeJsonAtomic(file, value, { space = 2, newline = true, ...options } = {}) {
  return writeFileAtomic(file, `${JSON.stringify(value, null, space)}${newline ? "\n" : ""}`, options);
}

// A missing file is the default; a damaged one is moved aside (never overwritten later by the default) and reported.
// onCorrupt: "aside" (default) keeps the server running on the fallback, "throw" lets the caller refuse to start.
// onUnreadable: same choice for a file that exists but cannot be read (permissions, disk error); "throw" by default.
/**
 * @param {string} file
 * @param {any} fallback
 * @param {{ onCorrupt?: "aside" | "throw", onUnreadable?: "aside" | "throw", onAside?: (damage: { file: string, aside: string | null, error: Error }) => void, log?: { warn?: (line: string) => void } }} [options]
 */
export async function readJsonFile(file, fallback, { onCorrupt = "aside", onUnreadable = "throw", onAside, log = console } = {}) {
  const useFallback = () => (typeof fallback === "function" ? fallback() : fallback);
  const setAside = async (error) => {
    const copy = `${file}.corrupt-${Date.now()}`;
    const aside = await fs.rename(file, copy).then(() => copy, (failure) => { swallow("json-file.set-aside", { ignore: ["ENOENT"] })(failure); return null; });
    log.warn?.(`[storage] Could not read ${path.basename(file)} (${error.message}); using defaults. ${aside ? `Damaged file saved as ${path.basename(aside)}.` : "The damaged file could not be moved."}`);
    onAside?.({ file, aside, error });
    return useFallback();
  };
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return useFallback();
    if (onUnreadable === "throw") throw error;
    return setAside(error);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    if (onCorrupt === "throw") throw new CorruptJsonError(file, error);
    return setAside(error);
  }
}
