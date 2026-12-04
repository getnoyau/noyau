// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isStaleChunkError, reloadForStaleChunk } from "../apps/web/src/stale-chunk.js";

const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }; };

test("stale chunk after a deploy reloads once a minute at most", () => {
  const storage = memory(); let reloads = 0; const reload = () => { reloads += 1; };
  const error = new TypeError("Failed to fetch dynamically imported module: https://x/assets/terminal-view-abc.js");
  assert.equal(isStaleChunkError(error), true);
  assert.equal(reloadForStaleChunk(error, { storage, reload, now: 1_000_000 }), true);
  assert.equal(reloadForStaleChunk(error, { storage, reload, now: 1_030_000 }), false);
  assert.equal(reloadForStaleChunk(error, { storage, reload, now: 1_070_000 }), true);
  assert.equal(reloads, 2);
});

test("other errors never reload the page", () => {
  let reloads = 0;
  assert.equal(reloadForStaleChunk(new Error("x is not a function"), { storage: memory(), reload: () => { reloads += 1; } }), false);
  assert.equal(reloads, 0);
});
