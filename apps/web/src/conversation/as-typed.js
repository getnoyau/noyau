// SPDX-License-Identifier: AGPL-3.0-only
// A person's own message, shown with the Markdown of replies without losing a character of what they typed: only
// unambiguous constructs are formatted, everything else stays the source text, HTML included.
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";

export const GFM_AS_TYPED = { singleTilde: false };

// GFM finds some bare addresses by rewriting the tree afterwards, which loses where the text came from.
export function remarkKeepPositions() {
  const data = this.data();
  data.fromMarkdownExtensions = data.fromMarkdownExtensions.map((extension) => [extension].flat(2).map(({ transforms, ...rest }) => rest));
}

// In a pasted diff, "-" and "+" lines are content, not a list.
const LOOKS_LIKE_DIFF = /^(diff --git |@@ |\+\+\+ |--- a\/|\+ )/m;
const LINK_TARGET = /^(https?:|mailto:|file:|\/|#)/i;

const slice = (node, source) => source.slice(node.position.start.offset, node.position.end.offset);
const literal = (value) => ({ type: "text", value });

// Delimiters glued to letters or paths are globs, shell quotes or code, not formatting.
function standsAlone(node, source) {
  const before = source.charAt(node.position.start.offset - 1);
  const after = source.charAt(node.position.end.offset);
  return (!before || /[\s(«"'“]/.test(before)) && (!after || /[\s).,;:!?»"'”]/.test(after));
}

function isFormatted(node, source) {
  const raw = slice(node, source);
  if (node.type === "inlineCode") return raw.startsWith("`") && standsAlone(node, source);
  if (node.type === "strong") return /^\*\*[^/.]/.test(raw) && standsAlone(node, source);
  if (node.type !== "link") return false;
  if (raw.startsWith("[")) return LINK_TARGET.test(node.url);
  return !raw.startsWith("<");
}

// The source between two offsets, with the formatted inline nodes that lie in it. `isFlowed` is for list items and
// headings, whose box does not keep line breaks by itself.
function inline(nodes, source, from, to, found, isFlowed) {
  const out = [];
  const push = (text) => {
    if (!isFlowed) { if (text) out.push(literal(text)); return; }
    text.split("\n").forEach((line, index) => {
      if (index) out.push({ type: "break" });
      const value = index ? line.trimStart() : line;
      if (value) out.push(literal(value));
    });
  };
  let at = from;
  for (const node of nodes) {
    if (!isFormatted(node, source)) continue;
    push(source.slice(at, node.position.start.offset));
    found.rich = true;
    out.push(node.type === "inlineCode" ? node : { ...node, children: inline(node.children, source, node.children[0]?.position.start.offset ?? 0, node.children.at(-1)?.position.end.offset ?? 0, found, isFlowed) });
    at = node.position.end.offset;
  }
  push(source.slice(at, to));
  return out;
}

const within = (node, source, found) => (node.children.length
  ? inline(node.children, source, node.children[0].position.start.offset, node.children.at(-1).position.end.offset, found, true)
  : []);

function isList(node, source) {
  return node.children.every((item, index) => {
    const raw = slice(item, source);
    const marker = node.ordered ? /^(\d+)\.[ \t]+\S/.exec(raw) : /^[-*][ \t]+\S/.exec(raw);
    // Numbers that do not follow each other would be renumbered.
    if (!marker || (node.ordered && Number(marker[1]) !== (node.start ?? 1) + index)) return false;
    return item.children.every((child) => child.type === "paragraph" || (child.type === "list" && isList(child, source)));
  });
}

const isFence = (node, source) => /^(```|~~~)[\s\S]*\n[ \t]*(```|~~~)[ \t]*$/.test(slice(node, source));

// A "#" line followed by more lines is a shell comment.
const isHeading = (node, source) => node.children.length > 0 && /^#{1,6} /.test(slice(node, source))
  && /(^|\n[ \t]*\n)[ \t]*$/.test(source.slice(0, node.position.start.offset))
  && /^[ \t]*($|\n[ \t]*(\n|$))/.test(source.slice(node.position.end.offset));

function listAsTyped(node, source, found) {
  return { ...node, children: node.children.map((item) => ({ ...item, checked: null, children: item.children.map((child) => {
    if (child.type === "list") return listAsTyped(child, source, found);
    return { ...child, children: within(child, source, found) };
  }) })) };
}

function blockAsTyped(node, source, found) {
  if (node.type === "code") return isFence(node, source) ? node : null;
  if (node.type === "heading") return isHeading(node, source) ? { ...node, children: within(node, source, found) } : null;
  if (node.type === "list") return isList(node, source) ? listAsTyped(node, source, found) : null;
  if (node.type !== "table") return null;
  return { ...node, children: node.children.map((row) => ({ ...row, children: row.children.map((cell) => ({ ...cell, children: within(cell, source, found) })) })) };
}

// Rewrites the parsed tree; returns whether anything is formatted at all.
export function keepAsTyped(tree, source) {
  if (LOOKS_LIKE_DIFF.test(source)) return false;
  const found = { rich: false };
  const blocks = [];
  let at = 0;
  let paragraphs = [];
  const flush = (to) => {
    const text = source.slice(at, to);
    const from = at + (/^(?:[ \t]*\n)*/.exec(text)?.[0].length || 0);
    const end = at + text.trimEnd().length;
    if (end > from) blocks.push({ type: "paragraph", children: inline(paragraphs.flatMap((node) => node.children), source, from, end, found, false) });
    paragraphs = [];
  };
  for (const node of tree.children) {
    const block = blockAsTyped(node, source, found);
    if (block) {
      flush(node.position.start.offset);
      blocks.push(block);
      found.rich = true;
      at = node.position.end.offset;
    } else if (node.type === "paragraph") paragraphs.push(node);
  }
  flush(source.length);
  tree.children = blocks;
  return found.rich;
}

export const remarkAsTyped = () => (tree, file) => { keepAsTyped(tree, String(file.value)); };

const parser = unified().use(remarkParse).use(remarkGfm, GFM_AS_TYPED).use(remarkKeepPositions);

// False: the message is shown as plain text, as it always was.
export function isFormattedMessage(source) {
  return keepAsTyped(parser.parse(source), source);
}
