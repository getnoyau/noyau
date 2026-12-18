// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Only recognize a mention at a word boundary, immediately before the caret.
export function tagAtCaret(text, caret) {
  const prefix = String(text).slice(0, caret);
  const match = /(?:^|\s)([@*$#])([^\s@*$#]{0,80})$/u.exec(prefix);
  if (!match) return null;
  // "$" followed by a digit: an amount, not a skill.
  if (match[1] === "$" && /^\d/u.test(match[2])) return null;
  return { kind: { "@": "agent", "$": "skill", "#": "pr" }[match[1]] || "todo", query: match[2], start: caret - match[2].length - 1, end: caret };
}

export function tagMatches(value, query) {
  const normalize = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  return normalize(value).includes(normalize(query));
}

export function replaceTag(text, tag, reference) {
  return `${text.slice(0, tag.start)}${reference} ${text.slice(tag.end)}`;
}
