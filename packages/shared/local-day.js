// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Local calendar day (YYYY-MM-DD): toISOString() gives the UTC day, wrong at night depending on the timezone.
export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
