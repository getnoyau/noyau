// SPDX-License-Identifier: AGPL-3.0-only
// The TOML subset Codex writes in config.toml: [tables] with quoted/dotted keys, strings, numbers, booleans,
// arrays and inline tables. Anything else is skipped line by line instead of failing the whole file.

function parseKey(text) {
  const parts = [];
  let rest = text.trim();
  while (rest) {
    let match = /^"((?:[^"\\]|\\.)*)"\s*/.exec(rest) || /^'([^']*)'\s*/.exec(rest) || /^([A-Za-z0-9_-]+)\s*/.exec(rest);
    if (!match) return null;
    parts.push(match[0].startsWith('"') ? JSON.parse(`"${match[1]}"`) : match[1]);
    rest = rest.slice(match[0].length);
    if (!rest) break;
    if (!rest.startsWith(".")) return null;
    rest = rest.slice(1).trimStart();
  }
  return parts.length ? parts : null;
}

// Returns [value, remainingText] or null.
function parseValue(text) {
  const src = text.trimStart();
  let match;
  if ((match = /^"""([\s\S]*?)"""/.exec(src))) return [match[1].replace(/^\r?\n/, ""), src.slice(match[0].length)];
  if ((match = /^'''([\s\S]*?)'''/.exec(src))) return [match[1].replace(/^\r?\n/, ""), src.slice(match[0].length)];
  if ((match = /^"((?:[^"\\\n]|\\.)*)"/.exec(src))) {
    try { return [JSON.parse(`"${match[1]}"`), src.slice(match[0].length)]; } catch { return [match[1], src.slice(match[0].length)]; }
  }
  if ((match = /^'([^'\n]*)'/.exec(src))) return [match[1], src.slice(match[0].length)];
  if ((match = /^(true|false)\b/.exec(src))) return [match[1] === "true", src.slice(match[0].length)];
  if ((match = /^[+-]?\d[\d_]*(\.\d+)?([eE][+-]?\d+)?\b/.exec(src)) && !/^\d{4}-\d{2}/.test(src)) return [Number(match[0].replace(/_/g, "")), src.slice(match[0].length)];
  if ((match = /^\d{4}-\d{2}-\d{2}[^\s,\]}#]*/.exec(src))) return [match[0], src.slice(match[0].length)];
  if (src.startsWith("[")) {
    const out = [];
    let rest = src.slice(1);
    for (;;) {
      rest = rest.replace(/^(\s|#[^\n]*)*/, "");
      if (rest.startsWith("]")) return [out, rest.slice(1)];
      const item = parseValue(rest);
      if (!item) return null;
      out.push(item[0]);
      rest = item[1].replace(/^(\s|#[^\n]*)*/, "");
      if (rest.startsWith(",")) rest = rest.slice(1);
      else if (!rest.startsWith("]")) return null;
    }
  }
  if (src.startsWith("{")) {
    const out = {};
    let rest = src.slice(1).trimStart();
    if (rest.startsWith("}")) return [out, rest.slice(1)];
    for (;;) {
      const eq = rest.indexOf("=");
      if (eq < 0) return null;
      const key = parseKey(rest.slice(0, eq));
      const item = key && parseValue(rest.slice(eq + 1));
      if (!item) return null;
      assign(out, key, item[0]);
      rest = item[1].trimStart();
      if (rest.startsWith(",")) { rest = rest.slice(1).trimStart(); continue; }
      if (rest.startsWith("}")) return [out, rest.slice(1)];
      return null;
    }
  }
  return null;
}

function assign(target, keys, value) {
  let node = target;
  for (const key of keys.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== "object" || Array.isArray(node[key])) node[key] = {};
    node = node[key];
  }
  node[keys.at(-1)] = value;
}

function tableAt(root, keys, arrayItem) {
  let node = root;
  keys.forEach((key, index) => {
    const last = index === keys.length - 1;
    if (last && arrayItem) {
      if (!Array.isArray(node[key])) node[key] = [];
      node[key].push({});
      node = node[key].at(-1);
      return;
    }
    if (Array.isArray(node[key])) { node = node[key].at(-1); return; }
    if (!node[key] || typeof node[key] !== "object") node[key] = {};
    node = node[key];
  });
  return node;
}

export function parseToml(text) {
  const root = {};
  let current = root;
  let rest = String(text || "").replace(/\r\n/g, "\n");
  while (rest) {
    rest = rest.replace(/^(\s|#[^\n]*)+/, "");
    if (!rest) break;
    const header = /^\[(\[)?([^\]\n]+)\]\]?[ \t]*(#[^\n]*)?(\n|$)/.exec(rest);
    if (header) {
      const keys = parseKey(header[2]);
      current = keys ? tableAt(root, keys, Boolean(header[1])) : {};
      rest = rest.slice(header[0].length);
      continue;
    }
    const eq = /^([^=\n]+)=/.exec(rest);
    const keys = eq && parseKey(eq[1]);
    const item = keys && parseValue(rest.slice(eq[0].length));
    if (!item) {
      rest = rest.replace(/^[^\n]*\n?/, "");
      continue;
    }
    assign(current, keys, item[0]);
    rest = item[1].replace(/^[ \t]*(#[^\n]*)?/, "");
  }
  return root;
}
