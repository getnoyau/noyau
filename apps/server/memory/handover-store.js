// SPDX-License-Identifier: AGPL-3.0-only
// Handovers on disk: written before the old engine stops, so neither a crash nor a failed launch can lose one.
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";

const KEPT = 5;
const MAX_TOTAL_CHARS = 1_000_000;
const FILE = /^\d+-([a-f0-9]{6})\.json$/;

const folder = (directory) => path.join(directory, "handovers");
const fileNames = async (directory) => (await fs.readdir(folder(directory)).catch(() => [])).filter((name) => FILE.test(name)).sort();

// The oldest texts go first, except the very first request.
function bounded(messages) {
  let total = 0;
  const kept = [];
  for (const message of [...messages].reverse()) {
    total += message.text.length;
    if (total <= MAX_TOTAL_CHARS || message.n === 1) kept.unshift(message);
  }
  return kept;
}

export async function saveHandover(directory, packet, now = Date.now()) {
  await writeJsonAtomic(path.join(folder(directory), `${now}-${packet.id}.json`), { ...packet, messages: bounded(packet.messages) }, { space: 0, dirMode: 0o700 });
  const names = await fileNames(directory);
  await Promise.all(names.slice(0, -KEPT).map((name) => fs.rm(path.join(folder(directory), name), { force: true })));
}

export async function readHandover(directory, id) {
  const name = (await fileNames(directory)).findLast((item) => FILE.exec(item)[1] === id);
  return name ? readJsonFile(path.join(folder(directory), name), null) : null;
}

export async function listHandovers(directory) {
  const packets = await Promise.all((await fileNames(directory)).map((name) => readJsonFile(path.join(folder(directory), name), null)));
  return packets.filter(Boolean);
}

export const clearHandovers = (directory) => fs.rm(folder(directory), { recursive: true, force: true });
