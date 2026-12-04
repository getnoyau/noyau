// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaResetShort, quotaWindowLabel } from "./quota-format.js";
import { tr } from "../i18n.js";

test("libellés de fenêtre uniformes par langue", () => {
  for (const raw of ["5h", "5 h", " 5 H "]) { assert.equal(quotaWindowLabel(raw, "fr"), "5 h"); assert.equal(quotaWindowLabel(raw, "en"), "5h"); }
  assert.equal(quotaWindowLabel("7 j", "en"), "7d");
  assert.equal(quotaWindowLabel("7d", "es"), "7 d");
  assert.equal(quotaWindowLabel("7 j", "de"), "7 T");
  assert.equal(quotaWindowLabel("5h", "de"), "5 h");
  assert.equal(quotaWindowLabel("7d", "fr"), "7 j");
  assert.equal(quotaWindowLabel("Opus", "en"), "Opus");
});

test("reset relatif et court", () => {
  const now = Date.UTC(2026, 10, 26, 9, 0);
  assert.equal(quotaResetShort(null, { now, t: tr }), "");
  assert.equal(quotaResetShort("pas une date", { now, t: tr }), "");
  assert.equal(quotaResetShort(now + 40 * 60000, { now, t: tr }), "Renouvelé dans 40 min");
  assert.equal(quotaResetShort(now + 5 * 3600000, { now, t: tr }), "Renouvelé dans 5 h");
  assert.match(quotaResetShort(now + 3 * 86400000, { now, locale: "en-US", t: tr }), /^Renouvelé Sun \d+ (AM|PM)$/);
  assert.match(quotaResetShort(now + 9 * 86400000, { now, locale: "en-US", t: tr }), /^Renouvelé Dec 5$/);
  assert.equal(quotaResetShort(now - 1000, { now, t: tr }), "Renouvellement imminent");
});
