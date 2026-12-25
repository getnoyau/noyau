#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Hardcoded user-facing text in apps/web/src (AST scan): node scripts/i18n-scan.mjs [--files] [--list <file>] [--json]
// "certain": JSX text and title/placeholder/aria-label/alt/label values outside tr(). "probable": other sentence-like
// string literals outside tr()/trKey()/console/imports/classNames (20-30 % false positives: AI prompts, product names).
// "french": literals with French words or accents. Counts go down as texts move to keys in locales/en.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { isMainScript } from "./main-script.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEXT_ATTRIBUTES = new Set(["title", "placeholder", "aria-label", "alt", "label"]);
const SKIP_ATTRIBUTES = new Set(["className", "class", "id", "key", "href", "src", "type", "name", "role", "rel", "target", "style", "d", "viewBox", "fill", "stroke", "data-testid", "autoComplete", "inputMode", "pattern", "accept", "lang"]);
const TRANSLATORS = new Set(["tr", "trKey", "trCount", "trPlural", "trEnglish"]);
const SKIP_CALLEES = /^(console\.|require$|import$|fetch$|api|.*querySelector|.*\.(add|remove|toggle|contains)$|.*classList|.*(get|set|remove)Item$|.*addEventListener$|.*removeEventListener$|.*\.postMessage$|.*\.(test|match|replace|split|startsWith|endsWith|includes|indexOf|join)$|RegExp$|new URL$|.*\.(get|set|has|delete)$|.*\.(setAttribute|getAttribute)$|.*dispatch$|.*emit$|.*\.on$|.*send$|track$|.*log$|.*warn$|.*debug$)/;
const FRENCH = /[àâçéèêëîïôûùüœ]|\b(le|la|les|des|une|est|pour|avec|dans|sur|pas|vous|votre|nouveau|attente|travail|fait|ou|et|du|au|aux|ce|cette|sont|plus|sans|titre|vide|joint|jointe|fichier|externes|illisible|ordinateur|cours|aucun|aucune|impossible|erreur|presse|papiers|formule|inconnue|inconnu|indisponible|ouvre|relance|fermer|ajouter|supprimer|enregistrer|annuler|chargement|aucun|connexion|fichiers|dossier|projet|tâche|merci|bonjour)\b/i;
const CODE_LIKE = /^[\w$.:/#@-]+$|\{(?!\d\})|(?<!\{\d)\}|[<>=]|;\S|\b(var|calc|rgba?|px|rem|em)\(|^[a-z]+(-[a-z0-9]+)+( [a-z]+(-[a-z0-9]+)*)*$|^(application|text|image)\/|^https?:|^\.|^--|^\s*$|^[\w-]+\[[\w-]+(=[^\]]*)?\]$|^[\w[\]-]+(\|[\w[\]-]+){2,}|^[a-z]+(\+[a-z]+)+$|^[\w-]+\([^)]*\)$|^\([\w-]+: ?[\w-]+\)$|^[\w-]+(,\s?[\w-]+)+$|^[MmLlHhVvCcSsQqTtAaZz][\d\sMmLlHhVvCcSsQqTtAaZz.,-]*$/;

const words = (text) => (text.match(/\p{L}[\p{L}'’]*/gu) || []);
const clean = (text) => text.replace(/\s+/g, " ").trim();
const isText = (text) => {
  const value = clean(text);
  return /\p{L}/u.test(value) && [...value].length > 1 && !/^(https?:\/\/|[\w.-]+\.(com|org|dev|io|app)\b)/.test(value) && !/^[\p{Lu}\d_]+$/u.test(value) && !/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/.test(value);
};
const isSentence = (text) => {
  const value = clean(text);
  return words(value).length >= 2 && /^[\p{L}"«(¿¡…]/u.test(value) && !CODE_LIKE.test(value) && !CODE_LIKE.test(value.replace(/\{0\}/g, "x")) && !/^[a-z0-9+#]+( [a-z0-9+#]+){4,}$/.test(value) && /\p{Ll}/u.test(value);
};

function calleeName(node) {
  const callee = node.callee;
  if (!callee) return "";
  const name = (expr) => expr.type === "Identifier" ? expr.name : expr.type === "MemberExpression" ? `${name(expr.object)}.${expr.property.name || ""}` : expr.type === "ThisExpression" ? "this" : "";
  return node.type === "NewExpression" ? `new ${name(callee)}` : name(callee);
}

export function scanSource(source, { jsx = true } = {}) {
  const ast = parse(source, { sourceType: "module", plugins: ["jsx"], errorRecovery: true });
  const found = [];
  const add = (node, text, kind) => {
    const value = clean(text);
    found.push({ line: node.loc.start.line, text: value, kind, french: FRENCH.test(value) && /\p{L}{2}/u.test(value) });
  };
  const visit = (node, context) => {
    if (!node || typeof node.type !== "string") return;
    let next = context;
    if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "Directive") return;
    if (node.type === "CallExpression" || node.type === "NewExpression") {
      const name = calleeName(node);
      // Only the arguments are skipped: the callee chain (list.map(...).join()) may hold texts.
      if (TRANSLATORS.has(name) || SKIP_CALLEES.test(name)) { visit(node.callee, context); return; }
    }
    if (node.type === "JSXAttribute") {
      const attr = node.name.type === "JSXNamespacedName" ? node.name.name.name : node.name.name;
      if (SKIP_ATTRIBUTES.has(attr)) return;
      next = TEXT_ATTRIBUTES.has(attr) ? "attr-text" : "attr";
    }
    if (node.type === "JSXElement" || node.type === "JSXFragment") next = "jsx";
    if (node.type === "ObjectProperty" && !node.computed) { visit(node.value, context); return; }
    if (node.type === "MemberExpression" && !node.computed) { visit(node.object, context); return; }
    if (node.type === "BinaryExpression" && ["===", "!==", "==", "!="].includes(node.operator)) return;
    if (node.type === "SwitchCase") { for (const statement of node.consequent) visit(statement, context); return; }
    if (node.type === "JSXText") { if (isText(node.value)) add(node, node.value, "certain"); return; }
    if (node.type === "StringLiteral" || node.type === "TemplateLiteral") {
      const text = node.type === "StringLiteral" ? node.value : node.quasis.map((quasi) => quasi.value.cooked).join("{0}");
      if (context === "attr-text" && isText(text)) add(node, text, "certain");
      else if (context === "jsx-child" && isText(text)) add(node, text, "certain");
      else if (isSentence(text)) add(node, text, "probable");
      if (node.type === "TemplateLiteral") for (const expression of node.expressions) visit(expression, "code");
      return;
    }
    if (node.type === "JSXExpressionContainer" && context === "jsx") next = "jsx-child";
    for (const [key, child] of Object.entries(node)) {
      if (key === "loc" || key === "extra" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") continue;
      const childContext = node.type === "ConditionalExpression" && key === "test" ? "code"
        : node.type === "LogicalExpression" && key === "left" && node.operator === "&&" ? "code"
        : (next === "jsx-child" || next === "attr-text") && !["ConditionalExpression", "LogicalExpression", "JSXExpressionContainer", "SequenceExpression"].includes(node.type) && node.type !== "JSXElement" ? "code"
        : next;
      if (Array.isArray(child)) for (const item of child) visit(item, childContext);
      else if (child && typeof child === "object") visit(child, childContext);
    }
  };
  visit(ast.program, jsx ? "code" : "code");
  return found;
}

export const listFiles = () => fs.globSync("apps/web/src/**/*.{js,jsx}", { cwd: root })
  .map((file) => file.split(path.sep).join("/"))
  .filter((rel) => !/\.test\./.test(rel) && !rel.startsWith("apps/web/src/demo/") && !rel.startsWith("apps/web/src/locales/"))
  .sort();

function main() {
  const args = process.argv.slice(2);
  const listIndex = args.indexOf("--list");
  const only = listIndex >= 0 ? args[listIndex + 1] : null;
  const results = {};
  for (const rel of listFiles()) {
    if (only && !rel.endsWith(only)) continue;
    const items = scanSource(fs.readFileSync(path.join(root, rel), "utf8"));
    if (items.length) results[rel] = items;
  }
  const all = Object.values(results).flat();
  const count = (kind) => all.filter((item) => item.kind === kind).length;
  const summary = { certain: count("certain"), probable: count("probable"), french: all.filter((item) => item.french).length, files: Object.keys(results).length };
  if (args.includes("--json")) { console.log(JSON.stringify({ summary, results }, null, 2)); return; }
  if (only) for (const [file, items] of Object.entries(results)) for (const item of items) console.log(`${file}:${item.line}\t${item.kind}${item.french ? "+fr" : ""}\t${JSON.stringify(item.text)}`);
  if (args.includes("--files")) {
    const rows = Object.entries(results).map(([file, items]) => [file, items.length, items.filter((item) => item.kind === "certain").length]).sort((a, b) => b[1] - a[1]);
    for (const [file, total, certain] of rows) console.log(`${String(total).padStart(4)} ${String(certain).padStart(3)}  ${file}`);
  }
  console.log(`i18n-scan: certain ${summary.certain}, probable ${summary.probable}, french ${summary.french}, in ${summary.files} files`);
}

if (isMainScript(import.meta.url)) main();
