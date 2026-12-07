// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";

const TAIL_BYTES = 2 * 1024 * 1024;
// A task killed with its Claude process never reports back: past this age it no longer counts.
const MAX_AGE_MS = 2 * 3600_000;
// The notification lands as a user turn, or as a queued command when the agent was busy: read it on the raw line.
const NOTIFIED_TOOL_USE = /<task-notification>.*?<tool-use-id>([^<\s\\]+)<\/tool-use-id>/g;
// Subagents have their own transcript, read by SubagentReader: only commands are tracked here.
const SUBAGENT_TOOLS = new Set(["Agent", "Task"]);

/**
 * Background commands a Claude transcript started and that have not reported back yet.
 * Claude ends its turn while they run, then resumes when each one's task notification arrives.
 */
export function pendingBackgroundTasks(lines, { now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
  const pending = new Map();
  for (const line of lines) {
    let entry;
    try { entry = line.trim() ? JSON.parse(line) : null; } catch { continue; }
    const content = entry?.message?.content;
    if (entry?.type === "assistant" && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === "tool_use" && block.id && block.input?.run_in_background === true && !SUBAGENT_TOOLS.has(block.name)) pending.set(block.id, Date.parse(entry.timestamp || ""));
      }
    } else if (entry && line.includes("<task-notification>")) {
      for (const match of line.matchAll(NOTIFIED_TOOL_USE)) pending.delete(match[1]);
    }
  }
  return [...pending].filter(([, at]) => Number.isFinite(at) && now - at < maxAgeMs).map(([id]) => id);
}

export async function readPendingBackgroundTasks(file, options = {}) {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n");
    if (length < size) lines.shift(); // cut mid-line
    return pendingBackgroundTasks(lines, options);
  } finally {
    await handle.close();
  }
}
