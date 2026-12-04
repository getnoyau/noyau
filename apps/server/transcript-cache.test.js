// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { TranscriptCache } from "./transcript-cache.js";
import { readBoundedLines } from "./bounded-lines.js";

test("combined byte budget evicts the oldest entry and refuses oversized replacements", () => {
  const cache = new TranscriptCache(1600);
  const value = { entries: [{ text: "a".repeat(200) }] };
  cache.set("a", value);
  cache.set("b", value);
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("b"), value);
  cache.set("b", { entries: [{ text: "a".repeat(1000) }] });
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.bytes, 0);
});

test("byte-stream reader skips entire oversized lines and preserves split UTF-8", async () => {
  const lines = [];
  const input = Buffer.from("ok\n0123456789bad\n🙂\nlast");
  await readBoundedLines(Array.from(input, (byte) => Buffer.from([byte])), (line) => lines.push(line), 4);
  assert.deepEqual(lines, ["ok", "🙂", "last"]);
});

test("TTL expires stale entries and get refreshes LRU order", () => {
  let clock = 1000;
  const cache = new TranscriptCache(2000, 2, { ttlMs: 500, now: () => clock });
  const a = { entries: [{ text: "a" }] };
  const b = { entries: [{ text: "b" }] };
  const c = { entries: [{ text: "c" }] };
  cache.set("a", a);
  clock = 1200;
  cache.set("b", b);
  assert.equal(cache.get("a"), a);
  cache.set("c", c);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a"), a);
  clock = 1801;
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("c"), undefined);
  assert.equal(cache.bytes, 0);
});
