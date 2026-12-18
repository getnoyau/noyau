// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises';
import { parseTranscriptLine, classifyUserText, mayHoldMessage } from './transcript-events.js';

// Byte budget of a backward read, by messages wanted per role: a first opening never walks a whole 100 MB+ transcript.
export function tailBudget(perRole) {
  return perRole <= 20 ? 16 * 1024 * 1024 : perRole <= 50 ? 48 * 1024 * 1024 : 128 * 1024 * 1024;
}

// `since`: walk back to that date (ms), plus `olderEntries` messages before it, instead of counting messages per role.
// Walk backwards from the end until enough real conversation is found or the byte budget is spent.
// Lines without a message marker (tool calls, tool results: nearly all the bytes) are skipped before any decode or parse.
/**
 * @param {string} file
 * @param {string} assistant
 * @param {{ maxBytes?: number, chunkBytes?: number, perRole?: number, since?: number, olderEntries?: number, userOnly?: boolean, maxLineBytes?: number, filter?: boolean }} [options]
 */
export async function readConversationTail(file, assistant, { maxBytes, chunkBytes = 1024 * 1024, perRole = 20, since = 0, olderEntries = 0, userOnly = false, maxLineBytes = 2 * 1024 * 1024, filter = true } = {}) {
  const budget = maxBytes ?? tailBudget(perRole);
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    let end = stat.size, scanned = 0, skipped = 0, suffix = Buffer.alloc(0), dropping = false, users = 0, answers = 0, beforeSince = 0;
    const entries = [];
    const take = (line) => {
      if (!line.length || line.length > maxLineBytes) return;
      if (filter && !mayHoldMessage(line, assistant)) { skipped++; return; }
      const entry = parseTranscriptLine(line.toString('utf8'), assistant);
      if (!entry || (userOnly && entry.role !== "user")) return;
      if (entry.role === 'user' && classifyUserText(entry.text)) users++;
      else if (entry.role === 'assistant') answers++;
      if (entry.at && entry.at < since) beforeSince++;
      entries.push(entry);
    };
    // A last line still being written (no trailing newline) is read like the others: it is whole JSON or it fails to parse.
    const wantsMore = () => (since ? beforeSince < olderEntries : users < perRole || (!userOnly && answers < perRole));
    while (end > 0 && scanned < budget && wantsMore()) {
      const length = Math.min(chunkBytes, end, budget - scanned);
      end -= length; scanned += length;
      const block = Buffer.allocUnsafe(length);
      await handle.read(block, 0, length, end);
      let data = suffix.length ? Buffer.concat([block, suffix]) : block;
      if (dropping) {
        const cut = data.lastIndexOf(10);
        if (cut < 0) continue;
        data = data.subarray(0, cut + 1);
        dropping = false;
      }
      let cursor = data.length;
      while (cursor > 0) {
        const nl = data.lastIndexOf(10, cursor - 1);
        if (nl < 0) break;
        take(data.subarray(nl + 1, cursor));
        cursor = nl;
      }
      suffix = data.subarray(0, cursor);
      // A giant line (pasted file, tool output) is dropped whole instead of growing the buffer chunk after chunk.
      if (suffix.length > maxLineBytes) { suffix = Buffer.alloc(0); dropping = true; }
      // Copy: the remainder must not pin the whole chunk it was cut from.
      else if (suffix.length) suffix = Buffer.from(suffix);
    }
    if (end === 0 && !dropping && suffix.length) take(suffix);
    if (!entries.length && skipped) return readConversationTail(file, assistant, { maxBytes: budget, chunkBytes, perRole, since, olderEntries, userOnly, maxLineBytes, filter: false });
    // partial: the start of the file was not read, older messages may exist.
    return Object.assign(entries.reverse(), { partial: end > 0 });
  } finally { await handle.close(); }
}
