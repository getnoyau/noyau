// SPDX-License-Identifier: AGPL-3.0-only
// Prépare un message Markdown pour les formules : \( \) et \[ \] deviennent $ et $$, et un $ qui n'encadre pas une formule
// (montants, « $5 et $10 ») est échappé. Le code (blocs et `spans`) n'est jamais touché.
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
  // Hors $$…$$ : chaque paire de $ sur une ligne est une formule ou deux symboles monétaires.
  const kept = [];
  text = text.split(/(\$\$[\s\S]+?\$\$)/).map((part, index) => (index % 2 ? part : part
    .replace(/(^|[^\\$])\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$)/g, (match, before, inner) => {
      if (looksMath(inner)) { found.math = true; kept.push(`$${inner}$`); return `${before}\u0000${kept.length - 1}\u0000`; }
      return `${before}\\$${inner}\\$`;
    })
    // Un $ resté seul devant un chiffre ou une espace est un symbole monétaire.
    .replace(/(^|[^\\$])\$(?=[\d\s]|$)/gm, "$1\\$"))).join("");
  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)]);
}

export function prepareMath(text) {
  const value = String(text ?? "");
  if (!/\$|\\[([]/.test(value)) return { text: value, math: false };
  const found = { math: false };
  // Découpe : blocs de code clôturés, puis spans de code en ligne.
  const out = value.split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$)/m).map((block, index) => (index % 2 ? block
    : block.split(/(`+[^`]*?`+)/).map((part, inner) => (inner % 2 ? part : prose(part, found))).join(""))).join("");
  return found.math ? { text: out, math: true } : { text: value, math: false };
}
