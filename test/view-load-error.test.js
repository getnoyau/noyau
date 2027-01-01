// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isStaleChunkError, reloadForStaleChunk, reloadIfReplaced } from "../apps/web/src/stale-chunk.js";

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

const failed = new TypeError("Failed to fetch dynamically imported module: https://x/assets/notes-abc.js");

test("a failed download reloads the page only when the server answers", async () => {
  let reloads = 0;
  const options = { storage: null, reload: () => { reloads += 1; } };
  assert.equal(await reloadIfReplaced(failed, { ...options, ask: async () => { throw new TypeError("Failed to fetch"); } }), false);
  assert.equal(reloads, 0);
  assert.equal(await reloadIfReplaced(failed, { ...options, ask: async () => ({ ok: true }) }), true);
  assert.equal(reloads, 1);
});
