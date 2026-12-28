// SPDX-License-Identifier: AGPL-3.0-only
// A comment is typed on one line: a line break is typed as Enter, which sends on most sites, and a tab as Tab, which leaves the box.
// Never left to the driver of the computer: each one types them its own way.
const KEYS = /[\p{Cc}\u2028\u2029]/u;

export const holdsKeys = (text) => KEYS.test(String(text ?? ""));
export const onOneLine = (text) => String(text ?? "").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
