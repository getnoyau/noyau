// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { kpiSeries, kpiTrend } from "./kpi-trend.js";

const trend = (previous, value) => kpiTrend({ previous, value });

test("the change between two figures keeps their unit and precision", () => {
  assert.equal(trend("1,200", "1,350"), "+150");
  assert.equal(trend("5,9 %", "6,4 %"), "+0.5 %");
  assert.equal(trend("5.9%", "6.4%"), "+0.5%");
  assert.equal(trend("16 290 €", "18 420 €"), "+2,130 €");
  assert.equal(trend("1.240,50 €", "1.240,00 €"), "−0.5 €");
  assert.equal(trend("664 KB", "412 KB"), "−252 KB");
  assert.equal(trend("0.125", "0.250"), "+0.125");
  assert.equal(trend("€16,290", "€18,420"), "+€2,130");
});

test("no change is shown for text, another unit, the same value or a missing one", () => {
  assert.equal(trend("99 / 399", "99 / 499"), null);
  assert.equal(trend("900 KB", "1 MB"), null);
  assert.equal(trend("12", "12"), null);
  assert.equal(trend("not measured", "57"), null);
  assert.equal(kpiTrend({ value: "57" }), null);
});

test("the history draws only the numbers of the latest unit, and nothing below two", () => {
  const at = (value, day) => ({ value, at: `2026-12-0${day}T08:00:00.000Z` });
  assert.deepEqual(kpiSeries([at("900 KB", 1), at("not measured", 2), at("1.2 MB", 3), at("1.4 MB", 4)]).map((point) => point.number), [1.2, 1.4]);
  assert.deepEqual(kpiSeries([at("12", 1)]), []);
  assert.deepEqual(kpiSeries([at("none", 1), at("yes", 2)]), []);
  assert.deepEqual(kpiSeries(), []);
});
