// SPDX-License-Identifier: AGPL-3.0-only
// Markdown façon Obsidian pour l'éditeur visuel : surlignage, [[liens]], encadrés repliables, notes de bas de page,
// formules, HTML conservé tel quel. Sans React : chargé aussi par les tests Node (aller-retour sans perte).
import { InputRule, Mark, Node, markInputRule, markPasteRule, mergeAttributes } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList as BaseTaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Marked } from "marked";

export const CALLOUT_KINDS = ["note", "abstract", "info", "todo", "tip", "success", "question", "warning", "failure", "danger", "bug", "example", "quote"];
// Alias Obsidian ramenés à la famille qui donne couleur et icône.
const CALLOUT_FAMILY = { summary: "abstract", tldr: "abstract", hint: "tip", important: "tip", check: "success", done: "success", help: "question", faq: "question", caution: "warning", attention: "warning", fail: "failure", missing: "failure", error: "danger", cite: "quote" };
export const calloutFamily = (kind) => { const key = String(kind || "note").toLowerCase(); return CALLOUT_KINDS.includes(key) ? key : CALLOUT_FAMILY[key] || "note"; };

const inline = (name, start, pattern, build) => ({
  name, level: "inline",
  start: (src) => { const index = src.search(start); return index; },
  tokenize(src, tokens, lexer) { const match = pattern.exec(src); return match ? { type: name, raw: match[0], ...build(match, lexer) } : undefined; },
});

// ==surligné==
export const Highlight = Mark.create({
  name: "highlight",
  // Marque extérieure : « ==**gras**== » reste écrit ainsi.
  priority: 1000,
  parseHTML: () => [{ tag: "mark" }],
  renderHTML: ({ HTMLAttributes }) => ["mark", mergeAttributes(HTMLAttributes), 0],
  markdownTokenizer: inline("highlight", /(?<!\\)==/, /^==(?=[^\s=])((?:[^=\n\\]|\\.|=(?!=))*?[^\s=\\])==/, (match, lexer) => ({ text: match[1], tokens: lexer.inlineTokens(match[1]) })),
  parseMarkdown: (token, helpers) => helpers.applyMark("highlight", helpers.parseInline(token.tokens || [])),
  renderMarkdown: (node, helpers) => `==${helpers.renderChildren(node)}==`,
  addCommands() { return { toggleHighlight: () => ({ commands }) => commands.toggleMark(this.name) }; },
  addKeyboardShortcuts() { return { "Mod-Shift-h": () => this.editor.commands.toggleHighlight() }; },
  addInputRules() { return [markInputRule({ find: /(?:^|\s)(==(?!\s)([^=]+?)(?<!\s)==)$/, type: this.type })]; },
  addPasteRules() { return [markPasteRule({ find: /(?:^|\s)(==(?!\s)([^=]+?)(?<!\s)==)/g, type: this.type })]; },
});

// [[Note]], [[Note#Titre|alias]], ![[intégration]] : gardés mot pour mot, affichés en pastille.
export function wikiParts(raw) {
  const match = /^(!?)\[\[([^\]]*)\]\]$/.exec(String(raw || ""));
  const inner = (match?.[2] || "").replace(/\\\|/g, "|");
  const [target, alias] = [inner.split("|")[0], inner.split("|").slice(1).join("|")];
  const note = target.split("#")[0].trim();
  return { embed: Boolean(match?.[1]), target: note, label: alias.trim() && !/^\d+(x\d+)?$/.test(alias.trim()) ? alias.trim() : target.replace(/#\^?/, " › ").trim() || note };
}
export const WikiLink = Node.create({
  name: "wikiLink", group: "inline", inline: true, atom: true, selectable: true,
  addAttributes: () => ({ raw: { default: "[[]]" } }),
  parseHTML: () => [{ tag: "span[data-wiki]", getAttrs: (element) => ({ raw: element.getAttribute("data-wiki") }) }],
  renderHTML({ node }) {
    const parts = wikiParts(node.attrs.raw);
    return ["span", { "data-wiki": node.attrs.raw, "data-target": parts.target, class: `nyn-wiki${parts.embed ? " nyn-wiki-embed" : ""}`, role: "link", tabindex: "-1" }, parts.label];
  },
  renderText: ({ node }) => node.attrs.raw,
  markdownTokenizer: inline("wikiLink", /!?\[\[/, /^!?\[\[[^[\]\n]+\]\]/, () => ({})),
  parseMarkdown: (token, helpers) => helpers.createNode("wikiLink", { raw: token.raw }),
  renderMarkdown: (node) => node.attrs?.raw || "",
});

// Note de bas de page : appel [^1] et définition « [^1]: texte ».
export const FootnoteRef = Node.create({
  name: "footnoteRef", group: "inline", inline: true, atom: true,
  addAttributes: () => ({ label: { default: "1" } }),
  parseHTML: () => [{ tag: "sup[data-footnote]", getAttrs: (element) => ({ label: element.getAttribute("data-footnote") }) }],
  renderHTML: ({ node }) => ["sup", { "data-footnote": node.attrs.label, class: "nyn-fn-ref" }, node.attrs.label],
  renderText: ({ node }) => `[^${node.attrs.label}]`,
  markdownTokenizer: inline("footnoteRef", /\[\^/, /^\[\^([^\]\s]+)\](?!:)/, (match) => ({ label: match[1] })),
  parseMarkdown: (token, helpers) => helpers.createNode("footnoteRef", { label: token.label }),
  renderMarkdown: (node) => `[^${node.attrs?.label}]`,
});
export const FootnoteDef = Node.create({
  name: "footnoteDef", group: "block", content: "inline*", defining: true,
  addAttributes: () => ({ label: { default: "1" } }),
  parseHTML: () => [{ tag: "div[data-footnote-def]", getAttrs: (element) => ({ label: element.getAttribute("data-footnote-def") }) }],
  renderHTML: ({ node }) => ["div", { "data-footnote-def": node.attrs.label, class: "nyn-fn-def" }, ["span", { class: "nyn-fn-label", contenteditable: "false" }, node.attrs.label], ["span", { class: "nyn-fn-text" }, 0]],
  markdownTokenizer: {
    name: "footnoteDef", level: "block", start: (src) => src.search(/^\[\^/m),
    // Une seule ligne : une définition sur plusieurs lignes reste du HTML brut (RawBlock) pour ne rien perdre.
    tokenize(src, tokens, lexer) {
      const match = /^\[\^([^\]\s]+)\]:[ \t]?([^\n]*)(?:\n|$)/.exec(src);
      if (!match || /^(?: {2,}|\t)\S/.test(src.slice(match[0].length))) return undefined;
      return { type: "footnoteDef", raw: match[0], label: match[1], tokens: lexer.inlineTokens(match[2]) };
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("footnoteDef", { label: token.label }, helpers.parseInline(token.tokens || [])),
  renderMarkdown: (node, helpers) => `[^${node.attrs?.label}]: ${node.content ? helpers.renderChildren(node.content) : ""}`.trimEnd(),
});

// Formules : $x$ dans le texte, $$…$$ en bloc ; le source est gardé tel quel, rendu par KaTeX dans l'éditeur.
export const MathInline = Node.create({
  name: "mathInline", group: "inline", inline: true, atom: true, selectable: true,
  addAttributes: () => ({ latex: { default: "" } }),
  parseHTML: () => [{ tag: "span[data-math]", getAttrs: (element) => ({ latex: element.getAttribute("data-math") }) }],
  renderHTML: ({ node }) => ["span", { "data-math": node.attrs.latex, class: "nyn-math" }, node.attrs.latex],
  renderText: ({ node }) => `$${node.attrs.latex}$`,
  markdownTokenizer: inline("mathInline", /(?<![\\$])\$(?!\$)/, /^\$(?![\s$])((?:\\.|[^\\$\n])*?)(?<![\s\\])\$(?![\d$])/, (match) => ({ latex: match[1] })),
  parseMarkdown: (token, helpers) => helpers.createNode("mathInline", { latex: token.latex }),
  renderMarkdown: (node) => `$${node.attrs?.latex || ""}$`,
  addCommands() { return { insertMathInline: (latex = "") => ({ commands }) => commands.insertContent({ type: this.name, attrs: { latex } }) }; },
  addInputRules() {
    return [new InputRule({
      find: /(?:^|\s)(\$(?![\s$])([^$\n]+?)(?<!\s)\$)$/,
      handler: ({ state, range, match }) => { const start = range.from + match[0].indexOf(match[1]); state.tr.replaceWith(start, range.to, this.type.create({ latex: match[2] })); },
    })];
  },
});
export const MathBlock = Node.create({
  name: "mathBlock", group: "block", atom: true, selectable: true,
  addAttributes: () => ({ latex: { default: "\n\n" } }),
  parseHTML: () => [{ tag: "div[data-math-block]", getAttrs: (element) => ({ latex: element.getAttribute("data-math-block") }) }],
  renderHTML: ({ node }) => ["div", { "data-math-block": node.attrs.latex, class: "nyn-math-block" }, node.attrs.latex],
  markdownTokenizer: {
    name: "mathBlock", level: "block", start: (src) => src.search(/^ {0,3}\$\$/m),
    tokenize(src) { const match = /^ {0,3}\$\$((?:[^$\\]|\\[\s\S]|\$(?!\$))+?)\$\$[ \t]*(?:\n|$)/.exec(src); return match ? { type: "mathBlock", raw: match[0], latex: match[1] } : undefined; },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("mathBlock", { latex: token.latex }),
  renderMarkdown: (node) => `$$${node.attrs?.latex ?? ""}$$`,
  addCommands() { return { insertMathBlock: (latex = "\n\n") => ({ commands }) => commands.insertContent({ type: this.name, attrs: { latex } }) }; },
  addInputRules() {
    return [new InputRule({ find: /^\$\$\s$/, handler: ({ state, range }) => { const $from = state.doc.resolve(range.from); if ($from.parent.textContent.trim() !== "$$") return null; state.tr.replaceWith($from.before(), $from.after(), this.type.create()); } })];
  },
});

// > [!warning]- Titre : encadré typé, replié par défaut avec « - », ouvert avec « + ».
export const Callout = Node.create({
  name: "callout", group: "block", content: "block+", defining: true,
  addAttributes: () => ({ kind: { default: "note" }, fold: { default: "" }, title: { default: "" } }),
  parseHTML: () => [{ tag: "div[data-callout]", getAttrs: (element) => ({ kind: element.getAttribute("data-callout"), fold: element.getAttribute("data-fold") || "", title: element.getAttribute("data-title") || "" }) }],
  renderHTML: ({ node }) => ["div", { "data-callout": node.attrs.kind, "data-fold": node.attrs.fold, "data-title": node.attrs.title, class: `nyn-callout nyn-callout-${calloutFamily(node.attrs.kind)}` }, 0],
  markdownTokenizer: {
    name: "callout", level: "block", start: (src) => src.search(/^ {0,3}>[ \t]?\[!/m),
    tokenize(src, tokens, lexer) {
      const head = /^ {0,3}>[ \t]?\[!([A-Za-z][\w-]*)\]([+-]?)([^\n]*)(?:\n|$)/.exec(src);
      if (!head) return undefined;
      let raw = head[0];
      const lines = [];
      for (let line; (line = /^ {0,3}>([^\n]*)(?:\n|$)/.exec(src.slice(raw.length))) && line[0];) { raw += line[0]; lines.push(line[1].replace(/^[ \t]/, "")); }
      return { type: "callout", raw, kind: head[1], fold: head[2], title: head[3].trim(), tokens: lexer.blockTokens(lines.join("\n")) };
    },
  },
  parseMarkdown(token, helpers) {
    const children = (helpers.parseBlockChildren || helpers.parseChildren)(token.tokens || []);
    return helpers.createNode("callout", { kind: token.kind, fold: token.fold, title: token.title }, children.length ? children : [helpers.createNode("paragraph", {}, [])]);
  },
  renderMarkdown(node, helpers) {
    const { kind = "note", fold = "", title = "" } = node.attrs || {};
    const head = `> [!${kind}]${fold}${title ? ` ${title}` : ""}`;
    const body = (node.content || []).map((child, index) => (helpers.renderChild?.(child, index) ?? helpers.renderChildren([child])).split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n"));
    const empty = body.length === 1 && body[0] === ">";
    return empty ? head : [head, body.join("\n>\n")].join("\n");
  },
  addCommands() {
    return { setCallout: (attrs = { kind: "note" }) => ({ commands }) => commands.wrapIn(this.name, attrs), toggleCallout: (attrs = { kind: "note" }) => ({ commands }) => commands.toggleWrap(this.name, attrs) };
  },
  addInputRules() {
    // « [!tip] » tapé en tête d'une citation la change en encadré.
    return [new InputRule({
      find: /^\[!([A-Za-z][\w-]*)\]([+-]?)\s$/,
      handler: ({ state, range, match }) => {
        const $from = state.doc.resolve(range.from);
        const depth = $from.depth - 1;
        if (depth < 1 || $from.node(depth).type.name !== "blockquote" || $from.index(depth) !== 0) return null;
        state.tr.delete(range.from, range.to).setNodeMarkup($from.before(depth), this.type, { kind: match[1].toLowerCase(), fold: match[2], title: "" });
      },
    })];
  },
});

// HTML et syntaxes inconnues gardés mot pour mot : affichés comme source, jamais réécrits.
const BLOCK_TAGS = "address|article|aside|audio|blockquote|center|details|dialog|div|dl|fieldset|figure|footer|form|h[1-6]|header|hr|iframe|main|nav|ol|p|pre|script|section|style|summary|table|textarea|ul|video";
const HTML_BLOCK = new RegExp(`^ {0,3}(?:<!--[\\s\\S]*?-->|<\\/?(?:${BLOCK_TAGS})(?=[\\s/>])[^\\n]*)(?:\\n(?![ \\t]*\\n)[^\\n]*)*(?:\\n|$)`, "i");
const FOOTNOTE_LONG = /^\[\^[^\]\s]+\]:[^\n]*(?:\n(?:(?: {2,}|\t)[^\n]*|[ \t]*(?=\n(?: {2,}|\t)\S)))+(?:\n|$)/;
export const RawBlock = Node.create({
  name: "rawBlock", group: "block", atom: true, selectable: true,
  addAttributes: () => ({ raw: { default: "" } }),
  parseHTML: () => [{ tag: "pre[data-raw]", preserveWhitespace: "full", getAttrs: (element) => ({ raw: element.textContent }) }],
  renderHTML: ({ node }) => ["pre", { "data-raw": "", class: "nyn-raw", title: "HTML" }, node.attrs.raw],
  markdownTokenizer: {
    name: "rawBlock", level: "block", start: () => -1,
    tokenize(src) { const match = HTML_BLOCK.exec(src) || FOOTNOTE_LONG.exec(src); return match ? { type: "rawBlock", raw: match[0], text: match[0].replace(/\n+$/, "") } : undefined; },
  },
  parseMarkdown: (token, helpers) => helpers.createNode("rawBlock", { raw: token.text }),
  renderMarkdown: (node) => node.attrs?.raw || "",
});
export const RawInline = Node.create({
  name: "rawInline", group: "inline", inline: true, atom: true,
  addAttributes: () => ({ raw: { default: "" } }),
  parseHTML: () => [{ tag: "code[data-raw]", getAttrs: (element) => ({ raw: element.textContent }) }],
  renderHTML: ({ node }) => ["code", { "data-raw": "", class: "nyn-raw-inline" }, node.attrs.raw],
  renderText: ({ node }) => node.attrs.raw,
  markdownTokenizer: inline("rawInline", /<[!/A-Za-z]/, /^(?:<!--[\s\S]*?-->|<\/?[A-Za-z][\w-]*(?:\s[^<>\n]*)?\/?>)/, () => ({})),
  parseMarkdown: (token, helpers) => helpers.createNode("rawInline", { raw: token.raw }),
  renderMarkdown: (node) => node.attrs?.raw || "",
});

// Une URL nue reste nue au lieu de devenir « [url](url) ».
const bareUrl = (href, text) => Boolean(href) && text === href && /^(?:https?:\/\/|www\.)\S+$/i.test(href);
export const NoteLinkBase = Link.extend({
  renderMarkdown(node, helpers, context) {
    const href = node.attrs?.href || "";
    const title = node.attrs?.title || "";
    const text = helpers.renderChildren(node);
    if (!title && bareUrl(href, context?.meta?.markText)) return text;
    return title ? `[${text}](${href} "${title}")` : `[${text}](${href})`;
  },
});

export const OBSIDIAN_EXTENSIONS = [Highlight, WikiLink, FootnoteRef, FootnoteDef, MathInline, MathBlock, Callout, RawBlock, RawInline];
export const STARTER = { link: false, heading: { levels: [1, 2, 3, 4, 5, 6] } };

// Échappement minimal : Tiptap échappe tout « [ ] _ * ~ », ce qui casse [[liens]] et alourdit le fichier.
// On n'échappe que si le texte relu ne redonne pas exactement le même texte.
const BLOCK_START = /^(?:#{1,6}(?=[ \t]|$)|[-+*](?=[ \t])|\d{1,9}(?=[.)][ \t]|[.)]$)|>|`{3}|~{3}|(?:[-*_][ \t]*){3,}$|=+[ \t]*$|\|)/;
// « 1. » s'échappe en « 1\. », le reste par une barre devant le premier caractère.
const blockEscape = (text) => (/^\d/.test(text) ? text.replace(/^(\d+)([.)])/, "$1\\$2") : `\\${text}`);
const plainText = (tokens) => tokens.every((token) => token.type === "text" ? !token.tokens?.length || plainText(token.tokens) : token.type === "escape");
const flat = (tokens) => tokens.map((token) => (token.type === "text" && token.tokens?.length ? flat(token.tokens) : token.text)).join("");
const decode = (text) => text.replace(/&(lt|gt|amp|quot|#39);/g, (_, name) => ({ lt: "<", gt: ">", amp: "&", quot: "\"", "#39": "'" })[name]);
const originalEncode = MarkdownManager.prototype.encodeTextForMarkdown;
if (!MarkdownManager.prototype.__nyMinimalEscape) {
  MarkdownManager.prototype.__nyMinimalEscape = true;
  MarkdownManager.prototype.encodeTextForMarkdown = function encode(text, node, parentNode) {
    const inCode = (parentNode?.type && this.codeTypes.has(parentNode.type)) || (node.marks || []).some((mark) => this.codeTypes.has(typeof mark === "string" ? mark : mark.type));
    if (inCode || !text || (node.marks || []).some((mark) => mark.type === "link" && bareUrl(mark.attrs?.href, text))) return text;
    let out = text.replace(/\\(?=[!-/:-@[-`{-~]|$)/g, "\\\\").replace(/`/g, "\\`").replace(/<(?=[A-Za-z/!?])/g, "&lt;").replace(/&(?=#?\w+;)/g, "&amp;");
    const first = !node.marks?.length && parentNode?.content?.[0] === node && parentNode.type !== "codeBlock";
    if (first && BLOCK_START.test(out)) out = blockEscape(out);
    if (!this.hasMarked()) return originalEncode.call(this, text, node, parentNode);
    try {
      const tokens = new this.markedInstance.Lexer(this.markedInstance.defaults).inlineTokens(out);
      if (plainText(tokens) && decode(flat(tokens)) === text) return out;
    } catch { /* repli : échappement complet */ }
    const full = originalEncode.call(this, text, node, parentNode).replace(/([$=^|])/g, "\\$1");
    return first && BLOCK_START.test(full) && !full.startsWith("\\") ? blockEscape(full) : full;
  };
}

// marked hands a task list nested under "1. " with its later items one space deeper than the first, and
// Tiptap nests any deeper item. CommonMark needs two more columns to nest: snap the rest back to siblings.
const TASK_ITEM = /^( *)[-+*] +\[[ xX]\] /;
export function alignTaskSiblings(src) {
  const lines = src.split("\n");
  const levels = [];
  return lines.map((line) => {
    const match = line.match(TASK_ITEM);
    if (!match) return line;
    const indent = match[1].length;
    while (levels.length && indent < levels.at(-1)) levels.pop();
    const parent = levels.at(-1);
    if (parent === undefined || indent >= parent + 2) { levels.push(indent); return line; }
    return " ".repeat(parent) + line.slice(indent);
  }).join("\n");
}
const baseTokenizer = BaseTaskList.config.markdownTokenizer;
export const TaskList = BaseTaskList.extend({
  markdownTokenizer: {
    ...baseTokenizer,
    tokenize(src, tokens, lexer) {
      const token = baseTokenizer.tokenize(alignTaskSiblings(src), tokens, lexer);
      // Indentation only moves inside lines: the same number of lines of the original source was consumed.
      if (token?.raw) {
        const consumed = token.raw.split("\n");
        const ends = consumed.at(-1) === "";
        token.raw = src.split("\n").slice(0, consumed.length - (ends ? 1 : 0)).join("\n") + (ends ? "\n" : "");
      }
      return token;
    },
  },
});

// Extensions sans affichage, pour lire et écrire le Markdown hors éditeur (tests, contrôle de fidélité).
export function headlessExtensions() {
  return [StarterKit.configure(STARTER), NoteLinkBase, Image, TaskList, TaskItem.configure({ nested: true }), TableKit, ...OBSIDIAN_EXTENSIONS];
}

// Sortie de l'éditeur : pas de paragraphes « &nbsp; » ni de lignes vides en série, hors blocs de code.
export function tidyMarkdown(markdown) {
  return String(markdown || "").split(/(^```[\s\S]*?^```[^\n]*$|^\$\$[\s\S]*?\$\$[ \t]*$)/m).map((part, index) => (index % 2 ? part : part.replace(/^(?:&nbsp;| )[ \t]*$/gm, "").replace(/\n{3,}/g, "\n\n"))).join("").replace(/^\n+/, "").replace(/\s+$/, "");
}

// Contrôle de fidélité : le Markdown relu par l'éditeur puis réécrit doit donner le même rendu, échappements
// significatifs pour Obsidian compris ([[, $, ==, #…). Sinon la note s'ouvre en Markdown, sans rien perdre.
const canon = new Marked({ gfm: true });
// Seul « \# » compte en plus : l'échappeur vérifie déjà [[, $, == avec le vrai lecteur, pas les tags d'Obsidian.
canon.use({ renderer: { text(token) { return token.type === "escape" && token.text === "#" ? "\\#" : false; } } });
const normalize = (markdown) => canon.parse(String(markdown || "").replace(/\r\n?/g, "\n"))
  .replace(/<\/?p>/g, " ").replace(/<input [^>]*?(checked="")?[^>]*>/g, (match, checked) => (checked ? "[x]" : "[ ]"))
  .replace(/\s+/g, " ").replace(/ ?(<\/?(?:li|ul|ol|tr|td|th|thead|tbody|table|blockquote|h\d|pre|hr|br)[^>]*>) ?/g, "$1").trim();

let shared = null;
export const markdownManager = () => (shared ||= new MarkdownManager({ extensions: headlessExtensions() }));
export function roundTrip(markdown, manager = markdownManager()) { return tidyMarkdown(manager.serialize(manager.parse(String(markdown || "")))); }
export function markdownFidelity(markdown, manager = markdownManager()) {
  const source = String(markdown || "");
  if (!source.trim()) return { faithful: true, output: "" };
  // Le frontmatter YAML est une métadonnée Obsidian, pas une règle horizontale suivie
  // d'un titre Setext : le rendu HTML seul ne permet pas de distinguer ces deux cas.
  // Tant qu'il n'est pas éditable sans perte, conserver impérativement la source.
  if (/^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.test(source)) return { faithful: false, output: source };
  try {
    const output = roundTrip(source, manager);
    return { faithful: output === tidyMarkdown(source) || normalize(output) === normalize(source), output };
  } catch { return { faithful: false, output: source }; }
}
