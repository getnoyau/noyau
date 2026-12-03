// SPDX-License-Identifier: AGPL-3.0-only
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
    super(`${path.basename(file)} illisible : ${cause.message}`);
    Object.assign(this, { name: "CorruptJsonError", file, aside, cause });
  }
}

// Text is written to a sibling temp file, flushed, then renamed: a power cut leaves either the old file or the new one, never half of it.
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

export function writeJsonAtomic(file, value, { space = 2, newline = true, ...options } = {}) {
  return writeFileAtomic(file, `${JSON.stringify(value, null, space)}${newline ? "\n" : ""}`, options);
}

// A missing file is the default; a damaged one is moved aside (never overwritten later by the default) and reported.
// onCorrupt: "aside" (default) keeps the server running on the fallback, "throw" lets the caller refuse to start.
export async function readJsonFile(file, fallback, { onCorrupt = "aside", log = console } = {}) {
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return typeof fallback === "function" ? fallback() : fallback;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    if (onCorrupt === "throw") throw new CorruptJsonError(file, error);
    const aside = `${file}.corrupt-${Date.now()}`;
    await fs.rename(file, aside).catch(swallow("json-file.set-aside", { ignore: ["ENOENT"] }));
    log.warn?.(`[stockage] ${path.basename(file)} illisible (${error.message}) : valeurs par défaut, fichier abîmé gardé sous ${path.basename(aside)}.`);
    return typeof fallback === "function" ? fallback() : fallback;
  }
}
