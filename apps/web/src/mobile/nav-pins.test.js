// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { filterTiles, peakQuotaUsed, readLateTiles, readPins, togglePin, visiblePins, writeLateTiles, writePins } from "./nav-pins.js";

const memory = () => { const data = new Map(); return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: (key) => data.delete(key) }; };

test("pins survive a reload and ignore junk", () => {
  const storage = memory();
  assert.deepEqual(readPins(storage), []);
  writePins(["todos"], storage);
  assert.deepEqual(readPins(storage), ["todos"]);
  storage.setItem("noyau:mobile-pin", "{broken");
  assert.deepEqual(readPins(storage), []);
  storage.setItem("noyau:mobile-pin", JSON.stringify([42, "", "notes", "notes"]));
  assert.deepEqual(readPins(storage), ["notes"]);
  writePins([], storage);
  assert.equal(storage.getItem("noyau:mobile-pin"), null);
});

test("one pinned tile at most: a new pin replaces the old one, pinning again unpins", () => {
  assert.deepEqual(togglePin([], "todos"), ["todos"]);
  assert.deepEqual(togglePin(["todos"], "notes"), ["notes"]);
  assert.deepEqual(togglePin(["notes"], "notes"), []);
});

test("a pin whose tile is gone (module off, not admin) stays out of the bar", () => {
  assert.deepEqual(visiblePins(["admin"], [{ id: "todos" }]), []);
  assert.deepEqual(visiblePins(["todos"], [{ id: "todos" }]), ["todos"]);
});

test("peak quota use reads every engine and account window", () => {
  assert.equal(peakQuotaUsed(null), null);
  assert.equal(peakQuotaUsed({ codex: { windows: [] } }), null);
  assert.equal(peakQuotaUsed({
    codex: { windows: [{ remainingPercent: 80 }] },
    claude: { fiveHour: { remainingPercent: 36.4 }, sevenDay: { remainingPercent: 90 } },
    claudeAccounts: [{ windows: [{ remainingPercent: 50 }] }],
  }), 64);
  assert.equal(peakQuotaUsed({ x: { remainingPercent: -5 } }), 100);
});

test("tile search ignores accents and case", () => {
  const tiles = [{ id: "todos", label: "Tâches", keywords: ["todo"] }, { id: "notes", label: "Notes" }];
  assert.deepEqual(filterTiles(tiles, "tache").map((tile) => tile.id), ["todos"]);
  assert.deepEqual(filterTiles(tiles, "TODO").map((tile) => tile.id), ["todos"]);
  assert.equal(filterTiles(tiles, "  ").length, 2);
});

test("late tiles: kept per key, only the known late ids", () => {
  const storage = memory();
  assert.deepEqual(readLateTiles(storage, "k"), []);
  writeLateTiles(["admin", "todos", "files"], storage, "k");
  assert.deepEqual(readLateTiles(storage, "k"), ["admin", "files"]);
  assert.deepEqual(readLateTiles(storage, "other"), []);
  storage.setItem("k", "{bad");
  assert.deepEqual(readLateTiles(storage, "k"), []);
});
