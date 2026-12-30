// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What switching the easy address on changed, with the content before: switching off replays it backwards.
import fs from "node:fs/promises";
import path from "node:path";
import { easyDir } from "./certificate.js";

export const journalFile = (dataDir) => path.join(easyDir(dataDir), "journal.json");

/** @returns {Promise<any>} the journal, or null when the easy address is off */
export async function readJournal(dataDir) {
  const text = await fs.readFile(journalFile(dataDir), "utf8").catch((error) => { if (error.code === "ENOENT") return null; throw error; });
  return text === null ? null : JSON.parse(text);
}

export async function writeJournal(dataDir, journal) {
  const file = journalFile(dataDir), tmpPath = `${file}.tmp`;
  await fs.mkdir(easyDir(dataDir), { recursive: true, mode: 0o700 });
  await fs.writeFile(tmpPath, `${JSON.stringify(journal, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(tmpPath, file);
}

export const removeEasyFiles = (dataDir) => fs.rm(easyDir(dataDir), { recursive: true, force: true });
