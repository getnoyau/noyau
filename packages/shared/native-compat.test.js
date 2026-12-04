// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { RATING_RULES, nativeCompat, noteActiveDay, ratingAnswered, ratingDue } from "./native-compat.js";

test("an app older than the server's minimum must be updated first", () => {
  assert.equal(nativeCompat({ appVersion: "0.267.4", serverVersion: "0.290.0", serverMinApp: "0.280.0" }), "app-outdated");
  assert.equal(nativeCompat({ appVersion: "0.280.0", serverVersion: "0.290.0", serverMinApp: "0.280.0" }), "ok");
});

test("a server older than the app's minimum asks for a server update", () => {
  assert.equal(nativeCompat({ appVersion: "0.300.0", serverVersion: "0.250.0", serverMinApp: undefined, minServer: "0.260.0" }), "server-outdated");
  assert.equal(nativeCompat({ appVersion: "0.300.0", serverVersion: "0.260.0", minServer: "0.260.0" }), "ok");
});

test("missing or malformed versions never block the app", () => {
  assert.equal(nativeCompat({ appVersion: "0.267.4", serverVersion: undefined, serverMinApp: undefined }), "ok");
  assert.equal(nativeCompat({ appVersion: "dev", serverVersion: "x", serverMinApp: "nope" }), "ok");
});

const DAY = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 10, 1, 9);

function used(days) {
  let state = {};
  for (let day = 0; day < days; day += 1) state = noteActiveDay(state, start + day * DAY);
  return state;
}

test("rating waits for several days of real use", () => {
  assert.equal(ratingDue(used(1), start + 10 * DAY), false, "one launch is not a habit");
  assert.equal(ratingDue(used(4), start + 2 * DAY), false, "too soon after the first launch");
  assert.equal(ratingDue(used(4), start + 4 * DAY), true);
  assert.equal(noteActiveDay(noteActiveDay({}, start), start + 1000).days.length, 1, "same day counted once");
});

test("later snoozes, rate or never stop for good, and prompts are capped", () => {
  const now = start + 5 * DAY;
  const later = ratingAnswered(used(5), "later", now);
  assert.equal(ratingDue(later, now + DAY), false);
  assert.equal(ratingDue(later, now + RATING_RULES.snoozeDays * DAY), true);
  assert.equal(ratingDue(ratingAnswered(used(5), "rate", now), now + 400 * DAY), false);
  assert.equal(ratingDue(ratingAnswered(used(5), "never", now), now + 400 * DAY), false);
  let state = used(5);
  for (let index = 0; index < RATING_RULES.maxPrompts; index += 1) state = ratingAnswered(state, "later", now + index * 100 * DAY);
  assert.equal(ratingDue(state, now + 1000 * DAY), false);
});
