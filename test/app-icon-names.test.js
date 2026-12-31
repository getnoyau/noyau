// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";

const ROOT = path.resolve(import.meta.dirname, "..");
const WEB = path.join(ROOT, "apps/web/src");
// Its icons are its own drawings (settle, wake), not those of AppIcon.
const OTHER_ICON_SET = new Set(["apps/web/src/threads/threads-host.jsx"]);

const parseSource = (source) => parse(source, { sourceType: "module", plugins: ["jsx"] }).program;

function walk(node, visit) {
  if (Array.isArray(node)) { for (const item of node) walk(item, visit); return; }
  if (typeof node?.type !== "string") return;
  visit(node);
  for (const [key, value] of Object.entries(node)) if (key !== "loc" && value && typeof value === "object") walk(value, visit);
}

const keyName = (property) => property.key.name ?? property.key.value;

function objectsOf(program) {
  const objects = new Map();
  walk(program, (node) => {
    if (node.type === "VariableDeclarator" && node.init?.type === "ObjectExpression") objects.set(node.id.name, node.init);
  });
  return objects;
}

// The names an expression can give: a variable or a call says nothing here, a condition or a table gives each of its texts.
function namesIn(node, objects) {
  if (!node) return [];
  const all = (...nodes) => nodes.flatMap((item) => namesIn(item, objects));
  if (node.type === "StringLiteral") return [{ name: node.value, line: node.loc.start.line }];
  if (node.type === "JSXExpressionContainer") return all(node.expression);
  if (node.type === "ConditionalExpression") return all(node.consequent, node.alternate);
  if (node.type === "LogicalExpression") return node.operator === "&&" ? all(node.right) : all(node.left, node.right);
  if (node.type === "MemberExpression" && node.object.type === "Identifier" && node.computed) {
    return (objects.get(node.object.name)?.properties || []).flatMap((property) => all(property.value));
  }
  return [];
}

function usedNames(source, { importedObjects = () => new Map(), iconFields = true } = {}) {
  const program = parseSource(source);
  const objects = new Map([...importedObjects(program), ...objectsOf(program)]);
  const found = [];
  walk(program, (node) => {
    if (node.type === "JSXOpeningElement" && node.name.name === "AppIcon") {
      const attribute = node.attributes.find((item) => item.name?.name === "name");
      found.push(...namesIn(attribute?.value, objects));
    } else if (iconFields && node.type === "JSXAttribute" && node.name.name === "icon") found.push(...namesIn(node.value, objects));
    else if (iconFields && node.type === "ObjectProperty" && !node.computed && keyName(node) === "icon") found.push(...namesIn(node.value, objects));
  });
  return found;
}

function importedObjectsFrom(file) {
  return (program) => {
    const objects = new Map();
    for (const node of program.body) {
      if (node.type !== "ImportDeclaration" || !node.source.value.startsWith(".")) continue;
      const target = path.resolve(path.dirname(file), node.source.value);
      const wanted = node.specifiers.filter((item) => item.type === "ImportSpecifier" && /^[A-Z][A-Z_]+$/.test(item.imported.name));
      if (!wanted.length || !/\.jsx?$/.test(target) || !fs.existsSync(target)) continue;
      const exported = objectsOf(parseSource(fs.readFileSync(target, "utf8")));
      for (const item of wanted) if (exported.has(item.imported.name)) objects.set(item.local.name, exported.get(item.imported.name));
    }
    return objects;
  };
}

const drawn = new Set(objectsOf(parseSource(fs.readFileSync(path.join(WEB, "app-icon.jsx"), "utf8"))).get("paths").properties.map(keyName));

test("every icon name used by the interface is drawn by AppIcon", () => {
  const files = fs.readdirSync(WEB, { recursive: true }).map((file) => path.join(WEB, file))
    .filter((file) => /\.jsx?$/.test(file) && !/\.test\.jsx?$/.test(file));
  let count = 0;
  const unknown = [];
  for (const file of files) {
    const relative = path.relative(ROOT, file).split(path.sep).join("/");
    const names = usedNames(fs.readFileSync(file, "utf8"), { importedObjects: importedObjectsFrom(file), iconFields: !OTHER_ICON_SET.has(relative) });
    count += names.length;
    for (const { name, line } of names) if (!drawn.has(name)) unknown.push(`${relative}:${line} ${name}`);
  }
  assert.ok(count > 300, `only ${count} names read: the check no longer sees the icons`);
  assert.deepEqual(unknown, [], "AppIcon draws nothing for a name missing from app-icon.jsx");
});

test("the check reads conditions, tables and icon fields, not what a condition compares", () => {
  const source = `
    const ICONS = { on: "one", off: "two" };
    const item = { icon: ok ? "three" : "four" };
    const view = <Row icon="five"><AppIcon name={state === "copied" ? "six" : ICONS[state] || "seven"} /><AppIcon name={free} /></Row>;`;
  assert.deepEqual(usedNames(source).map((item) => item.name).sort(), ["five", "four", "one", "seven", "six", "three", "two"]);
});
