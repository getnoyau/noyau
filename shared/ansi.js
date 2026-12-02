// SPDX-License-Identifier: AGPL-3.0-only
// Sorties de commandes : couleurs SGR conservées, autres séquences de terminal retirées.
const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[PX^_][^\x1b]*\x1b\\|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;
const SGR = /\x1b\[([0-9;:]*)m/g;
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g;

export function hasAnsi(text) { return /\x1b\[/.test(String(text || "")); }

// Une barre de progression réécrite avec \r ne garde que son dernier état.
function collapseCarriageReturns(text) {
  return text.split("\n").map((line) => {
    const clean = line.endsWith("\r") ? line.slice(0, -1) : line;
    const index = clean.lastIndexOf("\r");
    return index < 0 ? clean : clean.slice(index + 1);
  }).join("\n");
}

function xterm256(n) {
  if (n < 16) return { index: n };
  if (n < 232) {
    const value = n - 16;
    const level = (step) => (step ? 55 + step * 40 : 0);
    return { rgb: [level(Math.floor(value / 36)), level(Math.floor(value / 6) % 6), level(value % 6)] };
  }
  const gray = 8 + (n - 232) * 10;
  return { rgb: [gray, gray, gray] };
}

function applyCodes(style, raw) {
  const codes = raw === "" ? [0] : raw.split(/[;:]/).map((part) => Number(part) || 0);
  const next = { ...style };
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i];
    if (code === 0) { for (const key of Object.keys(next)) delete next[key]; }
    else if (code === 1) next.bold = true;
    else if (code === 2) next.dim = true;
    else if (code === 3) next.italic = true;
    else if (code === 4) next.underline = true;
    else if (code === 7) next.inverse = true;
    else if (code === 9) next.strike = true;
    else if (code === 22) { delete next.bold; delete next.dim; }
    else if (code === 23) delete next.italic;
    else if (code === 24) delete next.underline;
    else if (code === 27) delete next.inverse;
    else if (code === 29) delete next.strike;
    else if (code >= 30 && code <= 37) next.fg = { index: code - 30 };
    else if (code >= 90 && code <= 97) next.fg = { index: code - 82 };
    else if (code >= 40 && code <= 47) next.bg = { index: code - 40 };
    else if (code >= 100 && code <= 107) next.bg = { index: code - 92 };
    else if (code === 39) delete next.fg;
    else if (code === 49) delete next.bg;
    else if (code === 38 || code === 48) {
      const key = code === 38 ? "fg" : "bg";
      if (codes[i + 1] === 5) { next[key] = xterm256(Math.min(255, codes[i + 2] || 0)); i += 2; }
      else if (codes[i + 1] === 2) { next[key] = { rgb: codes.slice(i + 2, i + 5).map((value) => Math.min(255, value || 0)) }; i += 4; }
    }
  }
  return next;
}

export function parseAnsi(input) {
  const text = collapseCarriageReturns(String(input || ""));
  const segments = [];
  let style = {};
  let last = 0;
  const push = (chunk) => {
    const clean = chunk.replace(ESCAPES, "").replace(CONTROL, "");
    if (!clean) return;
    const previous = segments[segments.length - 1];
    if (previous && previous.style === style) previous.text += clean;
    else segments.push({ text: clean, style });
  };
  for (const match of text.matchAll(SGR)) {
    push(text.slice(last, match.index));
    style = applyCodes(style, match[1]);
    last = match.index + match[0].length;
  }
  push(text.slice(last));
  return segments;
}

export function stripAnsi(input) { return parseAnsi(input).map((segment) => segment.text).join(""); }
