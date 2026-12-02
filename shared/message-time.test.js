// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { messageTime, messageTimeFull } from "./message-time.js";

const now = new Date(2026, 10, 26, 15, 0).getTime();

test("horodatage court en anglais et en français", () => {
  assert.equal(messageTime(new Date(2026, 10, 26, 9, 5), "en-US", now), "9:05 AM");
  assert.equal(messageTime(new Date(2026, 10, 26, 9, 5), "fr-FR", now), "09:05");
  assert.equal(messageTime(new Date(2026, 10, 24, 23, 13), "en-US", now), "Tue 11:13 PM");
  assert.equal(messageTime(new Date(2026, 10, 14, 23, 13), "en-US", now), "Nov 14");
  assert.equal(messageTime(new Date(2026, 10, 14, 23, 13), "fr-FR", now), "14 nov.");
  assert.equal(messageTime(new Date(2025, 0, 3), "en-US", now), "Jan 3, 2025");
  assert.equal(messageTime("pas une date", "en-US", now), "");
});

test("date complète pour l'infobulle", () => {
  assert.match(messageTimeFull(new Date(2026, 10, 14, 23, 13), "en-US"), /Saturday, November 14, 2026 at 11:13\sPM/);
});
