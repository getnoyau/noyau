// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Prepares a Markdown message for formulas: \( \) and \[ \] become $ and $$, and a $ that does not enclose a formula
// (amounts, "$5 and $10") is escaped. Code (blocks and `spans`) is never touched.
const MATH_CHARS = /[\\^_={}]/;

function looksMath(inner) {
  if (/^\s|\s$/.test(inner)) return false;
  if (MATH_CHARS.test(inner)) return true;
  return inner.length <= 12 && !/\s/.test(inner) && /[a-zA-Z]/.test(inner) && !/^\d/.test(inner);
}

function prose(segment, found) {
  let text = segment
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, body) => { found.math = true; return `$$${body}$$`; })
    .replace(/\\\((.+?)\\\)/g, (_, body) => { found.math = true; return `$${body.trim()}$`; });
  if (/\$\$[\s\S]+?\$\$/.test(text)) found.math = true;
  // Outside $$...$$: each pair of $ on a line is a formula or two currency symbols.
  const kept = [];
  text = text.split(/(\$\$[\s\S]+?\$\$)/).map((part, index) => (index % 2 ? part : part
    .replace(/(^|[^\\$])\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$)/g, (match, before, inner) => {
      if (looksMath(inner)) { found.math = true; kept.push(`$${inner}$`); return `${before}\u0000${kept.length - 1}\u0000`; }
      return `${before}\\$${inner}\\$`;
    })
    // A $ left alone before a digit or a space is a currency symbol.
    .replace(/(^|[^\\$])\$(?=[\d\s]|$)/gm, "$1\\$"))).join("");
  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]);
}

export function prepareMath(text) {
  const value = String(text ?? "");
  if (!/\$|\\[([]/.test(value)) return { text: value, math: false };
  const found = { math: false };
  // Split: fenced code blocks, then inline code spans.
  const out = value.split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$)/m).map((block, index) => (index % 2 ? block
    : block.split(/(`+[^`]*?`+)/).map((part, inner) => (inner % 2 ? part : prose(part, found))).join(""))).join("");
  return found.math ? { text: out, math: true } : { text: value, math: false };
}
