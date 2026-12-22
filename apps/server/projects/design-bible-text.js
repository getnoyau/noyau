// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What the files of a design bible say, read by plain scans: anyone who writes in a project writes them,
// and a pattern that backtracks would let one small file hold the whole server.

const SOURCE_MAX_CHARS = 1000;
const HEAD_BYTES = 4096;
const FENCE_MIN = 3;

const isSpace = (/** @type {string | undefined} */ char) => char !== undefined && char.trim() === "";
/** @param {string} text @param {number} at */
function skipSpaces(text, at) {
  let next = at;
  while (isSpace(text[next])) next += 1;
  return next;
}

/** @param {string} text */
function afterComments(text) {
  let at = skipSpaces(text, 0);
  while (text.startsWith("<!--", at)) {
    const end = text.indexOf("-->", at + 4);
    if (end < 0) return "";
    at = skipSpaces(text, end + 3);
  }
  return text.slice(at);
}

/** An XML declaration, comments and a plain doctype may come before the drawing. @param {string} head */
function startsAsSvg(head) {
  const declared = head.startsWith("<?xml") ? head.indexOf("?>") : -2;
  if (declared === -1) return false;
  let rest = afterComments(head.slice(declared + 2)).toLowerCase();
  if (rest.startsWith("<!doctype svg")) {
    const end = rest.indexOf(">");
    // A doctype that declares its own entities is refused.
    if (end < 0 || rest.slice(0, end).includes("[")) return false;
    rest = afterComments(rest.slice(end + 1));
  }
  return rest.startsWith("<svg") && (rest[4] === ">" || isSpace(rest[4]));
}

/** What a file is, from its first bytes: its name proves nothing. @param {Buffer} bytes */
export function imageType(bytes) {
  const ascii = (/** @type {number} */ from, /** @type {number} */ to) => bytes.toString("latin1", from, to);
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "gif";
  if (ascii(4, 8) === "ftyp" && ["avif", "avis"].some((brand) => ascii(8, 40).includes(brand))) return "avif";
  // trimStart also takes away a byte order mark.
  return startsAsSvg(bytes.toString("utf8", 0, HEAD_BYTES).trimStart()) ? "svg" : null;
}

/** The marks that open or close a block of code. @param {string} line */
function fenceOf(line) {
  const text = line.trimStart();
  const mark = text[0];
  if (mark !== "`" && mark !== "~") return null;
  let length = 0;
  while (text[length] === mark) length += 1;
  return length >= FENCE_MIN ? { mark, length } : null;
}

/** @param {string} line */
function withoutCode(line) {
  let kept = "";
  let at = 0;
  for (;;) {
    const open = line.indexOf("`", at);
    const close = open < 0 ? -1 : line.indexOf("`", open + 1);
    if (close < 0) return kept + line.slice(at);
    kept += line.slice(at, open);
    at = close + 1;
  }
}

/**
 * The images of one line: ![caption](source "title") or ![caption](<source> "title").
 * Reading goes on after what was read, also when it was no image, so each character is read a fixed number of times.
 * @param {string} line
 */
function imagesOfLine(line) {
  const found = [];
  const lastAngle = line.lastIndexOf(">");
  let titlesEnd = true;
  let at = line.indexOf("![");
  while (at >= 0) {
    const caption = line.indexOf("]", at + 2);
    if (caption < 0) break;
    let next = caption + 1;
    if (line[next] === "(") {
      next = skipSpaces(line, next + 1);
      const angled = line[next] === "<" && lastAngle > next + 1;
      const start = angled ? next + 1 : next;
      let end = start;
      if (angled) end = line.indexOf(">", start);
      else while (end < line.length && line[end] !== ")" && !isSpace(line[end])) end += 1;
      next = angled ? end + 1 : end;
      let close = skipSpaces(line, next);
      if (close > next && titlesEnd && (line[close] === "\"" || line[close] === "'")) {
        const after = afterTitle(line, close + 1);
        // No title ends further on: the next images do not look for one again.
        if (after < 0) titlesEnd = false;
        else { close = after; next = after; }
      }
      if (end > start && line[close] === ")") { found.push(line.slice(start, end)); next = close + 1; }
    }
    at = line.indexOf("![", next);
  }
  return found;
}

/** Where the bracket after a title is, or -1. @param {string} line @param {number} from */
function afterTitle(line, from) {
  let at = from;
  while (at < line.length) {
    const quote = line[at] === "\"" || line[at] === "'";
    at += 1;
    if (!quote) continue;
    at = skipSpaces(line, at);
    if (line[at] === ")") return at;
  }
  return -1;
}

/** The images a Markdown text cites, as written, once each. Code cites nothing. @param {string} text */
export function citedImages(text) {
  /** @type {Set<string>} */
  const found = new Set();
  /** @type {{ mark: string, length: number } | null} */
  let block = null;
  for (const line of text.split("\n")) {
    const fence = fenceOf(line);
    if (fence && (!block || (fence.mark === block.mark && fence.length >= block.length))) { block = block ? null : fence; continue; }
    if (block) continue;
    for (const source of imagesOfLine(withoutCode(line))) if (source.length <= SOURCE_MAX_CHARS) found.add(source);
  }
  return [...found];
}
