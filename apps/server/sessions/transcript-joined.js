// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Whether a transcript shows that an inbox message reached the conversation. Only its end is read: the message is recent.
import fs from "node:fs/promises";
import { joinedMessages } from "./inbox-line.js";

const TAIL_BYTES = 2 * 1024 * 1024;

function holds(line, id) {
  if (!line.includes(`noyau-message ${id}`)) return false;
  try { return joinedMessages(JSON.parse(line)).some((message) => message.id === id); } catch { return false; }
}

/** @param {string} file @param {string} id */
export async function transcriptJoined(file, id) {
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return false;
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    await handle.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf8").split("\n").some((line) => holds(line, id));
  } finally { await handle.close(); }
}
