// SPDX-License-Identifier: AGPL-3.0-only
// Telegram MarkdownV2 output: every reserved character escaped, code fences kept, long text split under the 4096 limit.
export const TELEGRAM_MESSAGE_LIMIT = 4096;
const RESERVED = /[_*[\]()~`>#+\-=|{}.!\\]/g;
const FENCE = "```";
// Room kept for the fence closed at the end of a chunk and reopened at the start of the next.
const FENCE_MARGIN = 8;

export const escapeMarkdown = (text) => String(text ?? "").replace(RESERVED, (char) => `\\${char}`);
const escapeCode = (text) => String(text ?? "").replace(/[`\\]/g, (char) => `\\${char}`);

/** Text shown exactly as it is, in as many code blocks as it takes: nothing of it is read as formatting. */
export const exactChunks = (text) => (String(text ?? "").match(/[\s\S]{1,1900}/g) || []).map((part) => `${FENCE}\n${escapeCode(part)}\n${FENCE}`);

// Agent text: fenced and inline code stay code, everything else is literal text.
export function formatAgentText(text) {
  return String(text ?? "").split(FENCE).map((part, index) => {
    if (index % 2 === 1) {
      const newline = part.indexOf("\n");
      // The language tag after ``` only names the block; a one-line fence has none.
      const body = newline >= 0 && /^[\w+-]*$/.test(part.slice(0, newline)) ? part.slice(newline + 1) : part;
      return `${FENCE}\n${escapeCode(body.replace(/\n$/, ""))}\n${FENCE}`;
    }
    const pieces = part.split("`");
    // An odd backtick count leaves the last one unmatched: it stays a literal character.
    const lastCode = pieces.length % 2 === 0 ? pieces.length - 2 : pieces.length;
    return pieces.map((piece, inner) => {
      if (inner % 2 === 0) return escapeMarkdown(piece);
      if (inner <= lastCode && piece && !piece.includes("\n")) return `\`${escapeCode(piece)}\``;
      return escapeMarkdown(inner <= lastCode ? `\`${piece}\`` : `\`${piece}`);
    }).join("");
  }).join("");
}

// Cuts at line breaks, then words, then characters; a fence cut in two is closed and reopened.
export function splitText(text, { limit = TELEGRAM_MESSAGE_LIMIT, measure = (value) => value.length } = {}) {
  const budget = limit - FENCE_MARGIN;
  const fits = (value) => measure(value) <= budget;
  const pieces = [];
  for (const line of String(text ?? "").split("\n")) {
    if (fits(line)) { pieces.push(line); continue; }
    let rest = line;
    while (rest && !fits(rest)) {
      let cut = rest.length;
      while (cut > 1 && !fits(rest.slice(0, cut))) cut = Math.floor(cut * 0.8);
      const space = rest.lastIndexOf(" ", cut);
      const at = space > cut / 2 ? space : cut;
      pieces.push(rest.slice(0, at));
      rest = rest.slice(at).replace(/^ /, "");
    }
    if (rest) pieces.push(rest);
  }
  const chunks = [];
  let current = null;
  for (const piece of pieces) {
    const joined = current === null ? piece : `${current}\n${piece}`;
    if (current !== null && !fits(joined)) { chunks.push(current); current = piece; } else current = joined;
  }
  if (current !== null && (current || !chunks.length)) chunks.push(current);
  let open = false;
  return chunks.map((chunk) => {
    const opened = open ? `${FENCE}\n${chunk}` : chunk;
    open = (opened.split(FENCE).length - 1) % 2 === 1;
    return open ? `${opened}\n${FENCE}` : opened;
  }).filter((chunk) => chunk.trim());
}

// Chunks ready for parse_mode MarkdownV2, each within the limit once escaped.
export function agentMessageChunks(text, { limit = TELEGRAM_MESSAGE_LIMIT } = {}) {
  return splitText(text, { limit, measure: (value) => formatAgentText(value).length }).map(formatAgentText);
}
