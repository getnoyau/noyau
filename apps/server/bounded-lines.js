// SPDX-License-Identifier: AGPL-3.0-only
// Skip an oversized JSONL record up to its newline; never interpret its suffix as another record.
export async function readBoundedLines(stream, onLine, maxLineBytes) {
  let chunks = [], bytes = 0;
  const emit = () => {
    if (bytes && bytes <= maxLineBytes) onLine(Buffer.concat(chunks, bytes).toString("utf8"));
    chunks = []; bytes = 0;
  };
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      bytes += part.length;
      if (bytes <= maxLineBytes) chunks.push(part);
      else if (chunks.length) chunks = [];
      if (end < 0) break;
      emit();
      start = end + 1;
    }
  }
  emit();
}
