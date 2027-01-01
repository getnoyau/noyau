// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Whether a transcript shows that a hook's context reached the conversation. Only its end is read: the message is recent.
import fs from "node:fs/promises";

const TAIL_BYTES = 2 * 1024 * 1024;

/** @param {string} file @param {string} mark */
export async function transcriptJoined(file, mark) {
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return false;
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    await handle.read(buffer, 0, buffer.length, size - buffer.length);
    // The attachment Claude writes for the context itself, not the hook's raw output.
    return buffer.toString("utf8").split("\n").some((line) => line.includes("hook_additional_context") && line.includes(mark));
  } finally { await handle.close(); }
}
