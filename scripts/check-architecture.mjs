#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Dependency rules of docs/architecture.md, checked on every relative import (tests excluded: they may reach anywhere).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainScript } from "./main-script.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = "{apps/server,apps/web/src,apps/runner,packages/shared,scripts}/**/*.{js,mjs,cjs,jsx}";
const EXCLUDED = /(^|\/)node_modules\/|\.test\.(js|mjs|jsx)$|(^|\/)test-support\//;
// Static `import … from`, `export … from`, side-effect `import "x"` and literal `import("x")`.
const IMPORT = /(?:^|[\s;}])(?:import|export)\s[^"'`;]*?from\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s*["']([^"']+)["']/gm;
// The public export puts an SPDX license line above it; TypeScript accepts leading comments.
const TS_CHECK = /^(#![^\n]*\n)?(\/\/[^\n]*\n)*?\/\/ @ts-check\b/;

const area = (file) => (file.startsWith("apps/web/src/") ? "web" : file.startsWith("apps/server/") ? "server" : file.startsWith("packages/shared/") ? "shared" : file.startsWith("apps/runner/") ? "runner" : "other");

// [from area, to area, allowed target pattern or null, reason]
const FORBIDDEN = [
  ["web", "server", null, "the web app talks to the server over HTTP only; move shared logic to packages/shared"],
  ["shared", "server", null, "packages/shared is imported by both sides and must not depend on an app"],
  ["shared", "web", null, "packages/shared is imported by both sides and must not depend on an app"],
  ["shared", "runner", null, "packages/shared must not depend on an app"],
  // The English locale table is the source text the server also speaks (agent messages, notifications).
  ["server", "web", /^apps\/web\/src\/locales\/en\.json$/, "the server must not import UI code"],
  ["runner", "server", null, "the runner is a separate signed bundle; share code through its protocol module"],
  ["runner", "web", null, "the runner is a separate signed bundle"],
];

export function importsOf(file, root = ROOT) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const found = [];
  for (const match of source.matchAll(IMPORT)) {
    const specifier = match[1] || match[2] || match[3];
    if (specifier.startsWith(".")) found.push({ specifier, target: path.normalize(path.join(path.dirname(file), specifier.split("?")[0])) });
  }
  return found;
}

export function findCycles(graph, scope) {
  let counter = 0;
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  const visit = (node) => {
    index.set(node, counter); low.set(node, counter); counter += 1;
    stack.push(node); onStack.add(node);
    for (const next of graph.get(node) || []) {
      if (!scope(next) || !graph.has(next)) continue;
      if (!index.has(next)) { visit(next); low.set(node, Math.min(low.get(node), low.get(next))); }
      else if (onStack.has(next)) low.set(node, Math.min(low.get(node), index.get(next)));
    }
    if (low.get(node) !== index.get(node)) return;
    const component = [];
    let member;
    do { member = stack.pop(); onStack.delete(member); component.push(member); } while (member !== node);
    if (component.length > 1) cycles.push(component.sort());
  };
  for (const node of graph.keys()) if (scope(node) && !index.has(node)) visit(node);
  return cycles;
}

export function checkArchitecture(root = ROOT) {
  const files = fs.globSync(SOURCES, { cwd: root }).filter((file) => !EXCLUDED.test(file)).sort();
  const problems = [];
  const graph = new Map();
  for (const file of files) {
    const targets = new Set();
    for (const { specifier, target } of importsOf(file, root)) {
      if (!fs.existsSync(path.join(root, target))) { problems.push(`${file}: import "${specifier}" does not resolve to a file`); continue; }
      targets.add(target);
      const rule = FORBIDDEN.find(([from, to, allowed]) => area(file) === from && area(target) === to && !allowed?.test(target));
      if (rule) problems.push(`${file}: imports ${target} (${rule[0]} -> ${rule[1]}): ${rule[3]}`);
    }
    graph.set(file, targets);
    if (area(file) === "shared" && !TS_CHECK.test(fs.readFileSync(path.join(root, file), "utf8"))) problems.push(`${file}: packages/shared modules start with // @ts-check`);
  }
  for (const cycle of findCycles(graph, (file) => area(file) === "server")) problems.push(`import cycle in apps/server: ${cycle.join(" -> ")}`);
  return { files: files.length, problems };
}

if (isMainScript(import.meta.url)) {
  const { files, problems } = checkArchitecture();
  for (const problem of problems) console.error(problem);
  if (problems.length) {
    console.error(`architecture: ${problems.length} problem(s). Rules: docs/architecture.md`);
    process.exit(1);
  }
  console.log(`architecture: ${files} files follow the dependency rules.`);
}
