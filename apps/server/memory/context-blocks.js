// SPDX-License-Identifier: AGPL-3.0-only
// Fits text into a budget by whole blocks: a paragraph, a list item, a table or a code block is kept or left out, never cut.
export const CHARS_PER_TOKEN = 4;
export const charsOf = (tokens) => Math.max(0, Math.round(tokens * CHARS_PER_TOKEN));

const FENCE = /^\s*(`{3,}|~{3,})/;
const TABLE_ROW = /^\s*\|/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const HEADING = /^\s*#{1,6}\s/;
const SENTENCE_END = /[.!?…:;](?=["'»)\]]*\s)/g;
// Below this, a shortened block says less than the line announcing what was left out.
const MIN_PART_CHARS = 80;
const DEFAULT_NOTE = (omitted) => `[… ${omitted} characters left out]`;

// { text, kind, gap }: gap is the separator that stood before the block, so joining every block gives the text back.
export function splitBlocks(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").trim().split("\n");
  const blocks = [];
  let current = null;
  let gap = "";
  let fence = null;
  const close = () => { if (current) blocks.push({ kind: current.kind, gap: current.gap, text: current.lines.join("\n") }); current = null; };
  const open = (kind, line) => { close(); current = { kind, gap: blocks.length ? gap || "\n" : "", lines: [line] }; gap = ""; };
  for (const line of lines) {
    if (fence) {
      current.lines.push(line);
      const mark = FENCE.exec(line)?.[1];
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) { fence = null; close(); }
      continue;
    }
    const mark = FENCE.exec(line)?.[1];
    if (mark) { open("code", line); fence = mark; continue; }
    if (!line.trim()) { close(); gap = gap ? `${gap}\n` : "\n\n"; continue; }
    const kind = TABLE_ROW.test(line) ? "table" : HEADING.test(line) ? "heading" : LIST_ITEM.test(line) ? "item" : "text";
    // A line that is not a new item continues the item or paragraph above it.
    const continues = current && ((kind === "table" && current.kind === "table") || (kind === "text" && ["text", "item"].includes(current.kind)));
    if (continues) current.lines.push(line);
    else open(kind, line);
  }
  close();
  return blocks;
}

export const joinBlocks = (blocks) => blocks.map((block, index) => (index ? block.gap : "") + block.text).join("");

// The start of one oversized block, ended at a row, a line, a sentence or a word; "" when nothing useful fits.
function shortenBlock(block, limit) {
  if (limit < MIN_PART_CHARS) return "";
  if (block.kind === "code" || block.kind === "table") {
    const lines = block.text.split("\n");
    const isClosed = block.kind === "code" && lines.length > 1 && FENCE.test(lines.at(-1));
    const closing = block.kind === "code" ? FENCE.exec(lines[0])[1] : "";
    const body = isClosed ? lines.slice(0, -1) : lines;
    // A table without its header and separator, or a fence with nothing in it, reads as noise.
    const minLines = block.kind === "table" ? 3 : 2;
    const kept = [];
    let size = closing ? closing.length + 1 : 0;
    for (const line of body) {
      if (size + line.length + 1 > limit) break;
      kept.push(line);
      size += line.length + 1;
    }
    return kept.length < minLines ? "" : [...kept, ...(closing ? [closing] : [])].join("\n");
  }
  const head = block.text.slice(0, limit);
  const newline = head.lastIndexOf("\n");
  let sentence = -1;
  for (const match of `${head} `.matchAll(SENTENCE_END)) sentence = match.index + 1;
  const end = Math.max(newline, sentence);
  if (end >= MIN_PART_CHARS / 2) return head.slice(0, end).trimEnd();
  const word = head.search(/\s\S*$/);
  return word >= MIN_PART_CHARS / 2 ? `${head.slice(0, word).trimEnd()} …` : "";
}

/**
 * Text within `limit` characters, made of whole blocks. Anything left out is announced by `note(omittedCharacters)`.
 * keep: "start" (default), "end" (the newest part) or "both".
 */
export function fitText(text, limit, { keep = "start", note = DEFAULT_NOTE } = {}) {
  const value = String(text || "").trim();
  if (value.length <= limit) return value;
  const reserve = note(value.length).length + 4;
  const room = limit - reserve;
  const announced = (kept) => note(Math.max(1, value.length - kept));
  if (room <= 0) return announced(0).length <= limit ? announced(0) : "";
  const blocks = splitBlocks(value);
  const head = [];
  const tail = [];
  let used = 0;
  let low = 0;
  let high = blocks.length - 1;
  const cost = (block) => block.text.length + Math.max(2, block.gap.length);
  let isFromEnd = keep === "end";
  let blockedStart = keep === "end";
  let blockedEnd = keep === "start";
  while (low <= high && !(blockedStart && blockedEnd)) {
    if (isFromEnd ? blockedEnd : blockedStart) { isFromEnd = !isFromEnd; continue; }
    const block = blocks[isFromEnd ? high : low];
    if (used + cost(block) > room) {
      if (isFromEnd) blockedEnd = true; else blockedStart = true;
    } else {
      used += cost(block);
      if (isFromEnd) { tail.unshift(block); high -= 1; } else { head.push(block); low += 1; }
    }
    if (keep === "both") isFromEnd = !isFromEnd;
  }
  // A heading whose section was left out announces nothing.
  while (head.length && low <= high && head.at(-1).kind === "heading") head.pop();
  if (!head.length && !tail.length) {
    const part = shortenBlock(blocks[keep === "end" ? blocks.length - 1 : 0], room);
    return part ? `${part}\n${announced(part.length)}` : announced(0);
  }
  const start = joinBlocks(head);
  const end = joinBlocks(tail);
  return [start, announced(start.length + end.length), end].filter(Boolean).join("\n\n");
}

/**
 * Items kept whole, in the given order of priority, then put back in their original order.
 * items: [{ text, ... }], returns { kept, omitted }.
 */
export function packItems(items, limit, { separator = 1 } = {}) {
  const kept = new Set();
  let used = 0;
  for (const item of items) {
    const cost = item.text.length + (kept.size ? separator : 0);
    if (used + cost > limit) continue;
    kept.add(item);
    used += cost;
  }
  return { kept: items.filter((item) => kept.has(item)), omitted: items.filter((item) => !kept.has(item)), used };
}

/**
 * Sections in order of priority. Each `build(limit)` returns text within its limit; `max` caps a section so that one
 * never starves the next, and what a section leaves unused goes to the following ones. onPart(title, text): each section kept.
 */
export function packSections(sections, limit, onPart = () => {}) {
  const parts = [];
  let left = limit;
  for (const { title, max = Infinity, build } of sections) {
    const head = title ? `## ${title}\n` : "";
    const room = Math.min(max, left) - head.length - 2;
    if (room <= 0) continue;
    const text = String(build(room) || "").trim();
    // A section that ignores its limit is left out rather than cut.
    if (!text || text.length > room) continue;
    parts.push(head + text);
    onPart(title, text);
    left -= head.length + text.length + 2;
  }
  return parts.join("\n\n");
}
