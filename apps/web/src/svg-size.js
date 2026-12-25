// SPDX-License-Identifier: AGPL-3.0-only
// An SVG with only a viewBox has no size of its own: some browsers lay it out in a 300 x 150 box, and a canvas then squeezes that box.
const DRAWN_SIDE = 512;
const ROOT = /^((?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype[^[>]*(?:\[[\s\S]*?\]\s*)?>)*)<svg((?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*>)/i;
const attribute = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "is").exec(tag)?.[2].trim();
const isLength = (value) => /^\+?(?:\d+\.?\d*|\.\d+)(?:px|pt|pc|mm|cm|in|em|ex|rem)?$/i.test(value || "") && parseFloat(value) > 0;

// The text with a width and a height in the proportions of its viewBox; unchanged when it has both, or no usable viewBox.
export function sizedSvg(text) {
  const [head, prolog, tag] = ROOT.exec(text) || [];
  if (!head) return text;
  if (isLength(attribute(tag, "width")) && isLength(attribute(tag, "height"))) return text;
  const [, , width, height] = (attribute(tag, "viewBox") || "").split(/[\s,]+/).map(Number);
  if (!(width > 0 && height > 0)) return text;
  const scale = DRAWN_SIDE / Math.max(width, height);
  const bare = tag.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
  return `${prolog}<svg width="${width * scale}" height="${height * scale}"${bare}${text.slice(head.length)}`;
}

export async function sizedImage(blob) {
  if (!blob?.type?.startsWith("image/svg+xml")) return blob;
  const text = await blob.text();
  const sized = sizedSvg(text);
  return sized === text ? blob : new Blob([sized], { type: blob.type });
}
