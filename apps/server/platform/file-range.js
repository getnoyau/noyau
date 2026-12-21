// SPDX-License-Identifier: AGPL-3.0-only
// Bounded reads of large append-only files (transcripts, histories): only the needed bytes are loaded.
import fs from "node:fs/promises";

export async function readHead(file, bytes) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

// Last `bytes` of the file, as is: the first line may be cut.
export async function readLastBytes(file, bytes) {
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    const length = Math.min(bytes, stat.size);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, stat.size - length);
    return { text: buffer.toString("utf8"), isCut: length < stat.size };
  } finally {
    await handle.close();
  }
}

// Last `bytes` of the file; when the file is longer, the first (cut) line is dropped.
export async function readTail(file, bytes) {
  const { text, isCut } = await readLastBytes(file, bytes);
  return isCut ? text.slice(text.indexOf("\n") + 1) : text;
}

// Complete lines written from `offset` to `size`, as raw bytes, and the offset after the last one: a line still being
// written is left for the next read.
export async function readAppendedLines(file, offset, size) {
  const handle = await fs.open(file, "r");
  try {
    const block = Buffer.allocUnsafe(size - offset);
    const { bytesRead } = await handle.read(block, 0, block.length, offset);
    const end = block.subarray(0, bytesRead).lastIndexOf(10);
    const lines = [];
    for (let from = 0; from <= end;) {
      const stop = block.indexOf(10, from);
      if (stop > from) lines.push(block.subarray(from, stop));
      from = stop + 1;
    }
    return { lines, offset: offset + end + 1 };
  } finally {
    await handle.close();
  }
}
