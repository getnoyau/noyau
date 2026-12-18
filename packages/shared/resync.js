// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Messages that arrived since the local copy: compared by direction, date and start of text (server ids may be missing).
const keyOf = (message) => `${message?.direction || ""}|${message?.at ?? ""}|${String(message?.text || "").slice(0, 120)}`;

export function newMessageCount(cached, fresh) {
  if (!Array.isArray(fresh) || !fresh.length) return 0;
  const known = new Set((Array.isArray(cached) ? cached : []).map(keyOf));
  return fresh.filter((message) => !known.has(keyOf(message))).length;
}
