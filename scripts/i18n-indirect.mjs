// SPDX-License-Identifier: AGPL-3.0-only
// Strings that reach tr() through a variable: tr(item.label), tr(label) with label = "Copy key", label tables mapped into tr().
// A name passed to tr() marks every string literal of the same file assigned to that name (object property, variable,
// default parameter); each one must be a catalog key or an English text of en.json, or it stays English in every language.
import { parse } from "@babel/parser";

const TRANSLATORS = new Set(["tr", "trKey", "trCount", "trPlural"]);

const calleeName = (node) => node.type === "Identifier" ? node.name : node.type === "MemberExpression" && !node.computed ? node.property.name : null;

// Names a tr() argument reads its text from; string literals in the argument itself are returned too.
function sources(node, names, literals) {
  if (!node) return;
  if (node.type === "Identifier") names.add(node.name);
  else if (node.type === "MemberExpression" && !node.computed) names.add(node.property.name);
  else if (node.type === "StringLiteral") literals.push(node);
  else if (node.type === "ConditionalExpression") { sources(node.consequent, names, literals); sources(node.alternate, names, literals); }
  else if (node.type === "LogicalExpression") { sources(node.left, names, literals); sources(node.right, names, literals); }
}

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key in node) {
    if (key === "loc" || key === "start" || key === "end" || key === "extra") continue;
    const child = node[key];
    if (Array.isArray(child)) for (const item of child) walk(item, visit);
    else if (child && typeof child.type === "string") walk(child, visit);
  }
}

// Literal string values assigned to a name: { label: "x" }, const label = "x", ({ label = "x" }), cond ? "x" : "y".
function assignedLiterals(value) {
  if (!value) return [];
  if (value.type === "StringLiteral") return [value];
  if (value.type === "ConditionalExpression") return [...assignedLiterals(value.consequent), ...assignedLiterals(value.alternate)];
  if (value.type === "LogicalExpression") return assignedLiterals(value.right);
  return [];
}

export function findIndirectTexts(source, file, isCatalogText) {
  let ast;
  try { ast = parse(source, { sourceType: "module", plugins: ["jsx"], errorRecovery: true }); } catch { return []; }
  const names = new Set();
  const direct = [];
  const assignments = [];
  walk(ast.program, (node) => {
    if (node.type === "CallExpression" && TRANSLATORS.has(calleeName(node.callee))) {
      const name = calleeName(node.callee);
      const args = name === "trCount" || name === "trPlural" ? node.arguments.slice(1, 3) : node.arguments.slice(0, 1);
      // Literal arguments are already checked as keys; only names and the literal branches of expressions are new here.
      for (const arg of args) if (arg.type !== "StringLiteral") sources(arg, names, direct);
    } else if ((node.type === "ObjectProperty") && !node.computed) {
      const key = node.key.type === "Identifier" ? node.key.name : node.key.type === "StringLiteral" ? node.key.value : null;
      if (key) assignments.push([key, node.value]);
    } else if (node.type === "VariableDeclarator" && node.id.type === "Identifier") assignments.push([node.id.name, node.init]);
    else if (node.type === "AssignmentPattern" && node.left.type === "Identifier") assignments.push([node.left.name, node.right]);
  });
  const found = [...direct];
  for (const [name, value] of assignments) if (names.has(name)) found.push(...assignedLiterals(value));
  return found.filter((node) => !isCatalogText(node.value)).map((node) => `${file}:${node.loc.start.line}: "${node.value}" reaches tr() through a variable but is not in en.json`);
}
