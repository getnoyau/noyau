// SPDX-License-Identifier: AGPL-3.0-only
// Parsed entries contain strings and scalar metadata, not transcript attachments.
// Charge two bytes per UTF-16 code unit plus an allowance for each entry.
export const entryBytes = (entry) => 256 + 2 * (entry?.text?.length || 0);
export const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
const DEFAULT_TTL_MS = 30 * 60_000;

export class TranscriptCache {
  constructor(maxBytes = 32 * 1024 * 1024, maxFiles = 160, { ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
    this.maxBytes = maxBytes;
    this.maxFiles = maxFiles;
    this.ttlMs = ttlMs;
    this.now = now;
    this.clear();
  }

  clear() { this.files = new Map(); this.bytes = 0; }

  pruneExpired(currentTime = this.now()) {
    if (this.ttlMs <= 0) return;
    for (const [file, item] of this.files) {
      if (currentTime - item.at <= this.ttlMs) break;
      this.delete(file);
    }
  }

  get(file) {
    const item = this.files.get(file);
    if (!item) return undefined;
    const currentTime = this.now();
    if (this.ttlMs > 0 && currentTime - item.at > this.ttlMs) {
      this.delete(file);
      return undefined;
    }
    this.files.delete(file);
    this.files.set(file, { ...item, at: currentTime });
    return item.value;
  }

  delete(file) {
    this.bytes -= this.files.get(file)?.bytes || 0;
    this.files.delete(file);
  }

  set(file, value) {
    this.delete(file);
    const bytes = value.entries.reduce((sum, entry) => sum + entryBytes(entry), 256);
    if (bytes > Math.min(this.maxBytes, MAX_TRANSCRIPT_BYTES)) return;
    const currentTime = this.now();
    this.pruneExpired(currentTime);
    while (this.files.size && (this.bytes + bytes > this.maxBytes || this.files.size >= this.maxFiles)) {
      this.delete(this.files.keys().next().value);
    }
    this.files.set(file, { bytes, at: currentTime, value });
    this.bytes += bytes;
  }
}
