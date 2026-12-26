// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { isStaleChunkError, leavingMsLeft, notePageLeaving, notePageShown, reloadForStaleChunk } from "../apps/web/src/stale-chunk.js";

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

test("a download cancelled by leaving the page never brings the person back", () => {
  const storage = memory(); let reloads = 0; const reload = () => { reloads += 1; };
  const error = new TypeError("error loading dynamically imported module: https://x/assets/notes-abc.js");
  notePageLeaving(1_000_000);
  assert.equal(reloadForStaleChunk(error, { storage, reload, now: 1_000_050 }), false);
  assert.equal(reloads, 0);
  // Still on the page (a file download, a refused exit): the recovery works again.
  assert.equal(reloadForStaleChunk(error, { storage, reload, now: 1_010_000 }), true);
  notePageLeaving(2_000_000);
  notePageShown();
  assert.equal(reloadForStaleChunk(error, { storage, reload, now: 2_000_050 }), true);
  assert.equal(reloads, 2);
});

test("a cancelled download keeps its loading state for five seconds after leaving, another error never does", () => {
  const error = new TypeError("Importing a module script failed.");
  notePageShown();
  assert.equal(leavingMsLeft(error, 1_000_000), 0);
  notePageLeaving(1_000_000);
  assert.equal(leavingMsLeft(error, 1_001_000), 4_000);
  assert.equal(leavingMsLeft(error, 1_005_000), 0);
  assert.equal(leavingMsLeft(new Error("x is not a function"), 1_001_000), 0);
  notePageShown();
});
