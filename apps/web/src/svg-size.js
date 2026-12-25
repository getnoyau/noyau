// SPDX-License-Identifier: AGPL-3.0-only
// An SVG with only a viewBox has no size of its own: some browsers lay it out in a 300 x 150 box, and a canvas then squeezes that box.
const DRAWN_SIDE = 512;
const SPACE = /\s*/y;
const ROOT_TAG = /<svg((?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*>)/iy;
const attribute = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "is").exec(tag)?.[2].trim();
const isLength = (value) => /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:px|pt|pc|mm|cm|in|em|ex|rem)?$/i.test(value || "") && parseFloat(value) > 0;

function skipSpace(text, at) {
  SPACE.lastIndex = at;
  SPACE.test(text);
  return SPACE.lastIndex;
}
const after = (text, mark, at) => { const found = text.indexOf(mark, at); return found < 0 ? -1 : found + mark.length; };

// The end of a doctype, past its internal subset if it has one; -1 when it is not closed.
function doctypeEnd(text, at) {
  const close = text.indexOf(">", at);
  if (close < 0) return -1;
  const open = text.slice(at, close).indexOf("[");
  if (open < 0) return close + 1;
  for (let end = after(text, "]", at + open); end > 0; end = after(text, "]", end)) {
    const next = skipSpace(text, end);
    if (text[next] === ">") return next + 1;
  }
  return -1;
}

// Where the root element starts. Step by step, not one expression: a logo is a file of the project, and backtracking over its comments froze the page.
function rootStart(text) {
  let at = skipSpace(text, 0);
  while (at >= 0) {
    if (text.startsWith("<!--", at)) at = after(text, "-->", at + 4);
    else if (text.startsWith("<?", at)) at = after(text, "?>", at + 2);
    else if (text.slice(at, at + 9).toLowerCase() === "<!doctype") at = doctypeEnd(text, at);
    else return at;
    if (at >= 0) at = skipSpace(text, at);
  }
  return -1;
}

// The text with a width and a height in the proportions of its viewBox; unchanged when it has both, or no usable viewBox.
export function sizedSvg(text) {
  const start = rootStart(text);
  if (start < 0) return text;
  ROOT_TAG.lastIndex = start;
  const [root, tag] = ROOT_TAG.exec(text) || [];
  if (!root) return text;
  if (isLength(attribute(tag, "width")) && isLength(attribute(tag, "height"))) return text;
  const [, , width, height] = (attribute(tag, "viewBox") || "").split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0)) return text;
  const scale = DRAWN_SIDE / Math.max(width, height);
  const bare = tag.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
  return `${text.slice(0, start)}<svg width="${width * scale}" height="${height * scale}"${bare}${text.slice(start + root.length)}`;
}

export async function sizedImage(blob) {
  if (!blob?.type?.startsWith("image/svg+xml")) return blob;
  const text = await blob.text();
  const sized = sizedSvg(text);
  return sized === text ? blob : new Blob([sized], { type: blob.type });
}
