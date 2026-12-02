// SPDX-License-Identifier: AGPL-3.0-only
// Jour civil local (AAAA-MM-JJ) : toISOString() donne le jour UTC, faux la nuit selon le fuseau.
export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
