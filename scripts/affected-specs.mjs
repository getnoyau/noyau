#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Which e2e specs a change can break: files changed since a base commit -> spec paths, one per line on stdout.
// The single line "all" asks for the full suite. Reasons go to stderr. Used by the automatic suites on branches and
// by the merge queue: node scripts/affected-specs.mjs --base <sha> [--head <ref>] [--direct] [--no-smoke] [--explain]
// --direct: what differs between the two commits themselves, not since they parted, to know which results of the first one still
// hold for the second. A file that selects no spec then answers "all", unless no spec can read it (INERT_FILES).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isMainScript } from "./main-script.mjs";

export const ALL = "all";
// Always run, whatever changed: a quick pass over login, the home screen and a conversation.
export const SMOKE_SPECS = ["e2e/a11y-smoke.spec.mjs", "e2e/login-screen.spec.mjs", "e2e/home-empty.spec.mjs"];
// A change here can move every screen or the test setup itself.
export const FULL_SUITE_TRIGGERS = [
  /^playwright\.config\.mjs$/,
  /^apps\/web\/index\.html$/,
  /^apps\/web\/public\/(theme-boot|boot-fallback)\.js$/,
  /^apps\/web\/src\/design\/(tokens|themes|theme-light|theme-neutral)\.css$/,
  /^e2e\/quarantine\.mjs$/,
];
// Build configuration: the build, the checks (bundle budget included) and the unit tests run on every branch anyway;
// the smoke specs check the built app starts.
export const BUILD_ONLY_FILES = [/^vite\.config\.js$/];
// No spec of the app reads these. Not listed, on purpose: data read without an import (translations, playbooks, icons).
export const INERT_FILES = [
  /^(\.claude|\.githooks|\.github|changelog\.d|evals|infra|apps\/site|scripts\/perf|scripts\/test-vm)\//, /^docs\/.+\.md$/, /^[A-Z_]+\.md$/, /^(apps|packages|scripts|test)\/.+\.test\.(c|m)?jsx?$/,
  /^scripts\/(affected-specs|branch-proof|changelog-fragments|domain-specs|machine-lock|machine-line|merge-gate|merge-queue(-batch|-git)?|suites(-queue|-runner|-vm)?|tied-process)\.mjs$/,
];
const PACKAGE_FILES = /^package(-lock)?\.json$/;
const UNIT_TEST = /\.test\.(c|m)?jsx?$/;
// Dependencies that only build, lint or type the code: same treatment as the build configuration.
export const BUILD_TOOL_PACKAGES = [
  /^vite$/, /^@vitejs\//, /^eslint($|-)/, /^@eslint\//, /^typescript$/, /^typescript-eslint$/, /^@typescript-eslint\//, /^@types\//,
  /^stylelint($|-)/, /^globals$/, /^prettier$/, /^rollup$/, /^esbuild$/, /^postcss/, /^lightningcss/, /^terser$/,
];
// The test runner itself: the smoke specs, on every project the Playwright config declares.
export const TEST_RUNNER_PACKAGES = [/^@playwright\/test$/, /^playwright(-core)?$/];
// Packages the whole app loads but that only work in one place: a spec uses them when its text (or its own e2e
// helpers) names that place.
export const PACKAGE_HINTS = {
  "@xterm/": /terminal|xterm/i,
};
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
// An e2e helper imported by more specs than this share counts as shared: the full suite runs.
export const SHARED_HELPER_SHARE = 0.25;
const APP_ENTRY = "apps/web/index.html";
const SERVER_HELPER = "e2e/isolated-noyau.mjs";
// Specs not driving the app: what they test, as path prefixes.
export const PREFIX_DEPENDENCIES = {
  "e2e/site.spec.mjs": ["apps/site/", "scripts/build-site"],
};
// Specs on a real isolated server (e2e/isolated-noyau.mjs) run apps/server/index.js as a process: any server file.
const SERVER_PREFIXES = ["apps/server/", "packages/"];
// Lazy views of the app, opened only by specs that name them: view=<name> or one of these words. Lazy modules not
// listed here are loaded by every app spec.
export const VIEW_HINTS = {
  "apps/web/src/admin/admin-panel.jsx": /admin/i,
  "apps/web/src/agent-map.jsx": /map/i,
  "apps/web/src/missions/missions-view.jsx": /mission/i,
  "apps/web/src/notes.jsx": /note/i,
  "apps/web/src/plans-view.jsx": /plan/i,
  "apps/web/src/playbooks-view.jsx": /playbook/i,
  "apps/web/src/project-files/project-files.jsx": /file|fichier/i,
  "apps/web/src/setup-guide.jsx": /setup|guide/i,
  "apps/web/src/share-dialog.jsx": /shar|partag/i,
  "apps/web/src/shared-view.jsx": /shar|partag/i,
  "apps/web/src/skills-manager.jsx": /skill/i,
  "apps/web/src/views/multichat-view.jsx": /multichat|multi-chat/i,
  "apps/web/src/views/project-modal.jsx": /project|projet/i,
  "apps/web/src/views/projects-view.jsx": /project|projet/i,
  "apps/web/src/views/session-modals.jsx": /new agent|nouvel agent|new-agent|session-modal|creat|edit/i,
  "apps/web/src/views/settings-view.jsx": /setting|réglage|reglage/i,
  "apps/web/src/views/todos-view.jsx": /todo|task|tâche|tache/i,
  "apps/web/src/workflows-panel.jsx": /workflow/i,
};

const CODE_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];
const IMPORT_PATTERNS = [
  { regex: /(?:^|[^.\w$])(?:import|export)\s*(?:[\w*${}\s,]+?\s*from\s*)?["']([^"'\n]+)["']/g, isDynamic: false },
  { regex: /\bimport\(\s*["'`]([^"'`\n]+)["'`]\s*\)/g, isDynamic: true },
  { regex: /new URL\(\s*["']([^"'\n]+)["']\s*,\s*import\.meta\.url\s*\)/g, isDynamic: false },
  { regex: /@import\s+(?:url\()?["']([^"'\n]+)["']/g, isDynamic: false },
  { regex: /<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/g, isDynamic: false },
];

// Package names a file imports by bare specifier ("react", "@xterm/xterm/css/xterm.css" -> "@xterm/xterm").
export function parseBareImports(source) {
  const names = new Set();
  const patterns = [...IMPORT_PATTERNS, { regex: /\brequire\(\s*["']([^"'\n]+)["']\s*\)/g }];
  for (const { regex } of patterns) {
    for (const match of source.matchAll(regex)) {
      const specifier = match[1];
      if (/^[./]|^[a-z][\w+.-]*:/i.test(specifier)) continue; // relative, root or node:/http: URLs
      const parts = specifier.split("/");
      names.add(specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
    }
  }
  return names;
}

// What changed in the dependencies between two states of package.json and package-lock.json (texts, null if absent):
// { direct: names declared in package.json, transitive: other names, otherFields: package.json fields }, or null
// when a file does not parse.
export function dependencyChanges(before, after) {
  let pkgBefore, pkgAfter, lockBefore, lockAfter;
  try {
    [pkgBefore, pkgAfter, lockBefore, lockAfter] = [before.packageJson, after.packageJson, before.lock, after.lock].map((text) => (text ? JSON.parse(text) : {}));
  } catch {
    return null;
  }
  const declared = new Set(DEPENDENCY_FIELDS.flatMap((field) => [...Object.keys(pkgBefore[field] || {}), ...Object.keys(pkgAfter[field] || {})]));
  const changed = new Set();
  const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const changedKeys = (a = {}, b = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => differs(a[key], b[key]));
  for (const field of [...DEPENDENCY_FIELDS, "overrides"]) for (const name of changedKeys(pkgBefore[field], pkgAfter[field])) changed.add(name);
  const transitive = new Set();
  const packagesBefore = lockBefore.packages || {};
  const packagesAfter = lockAfter.packages || {};
  for (const key of changedKeys(packagesBefore, packagesAfter)) {
    if (!key.startsWith("node_modules/")) continue; // the root entry and workspace folders: their files are in the diff
    const name = key.split("node_modules/").pop();
    if (key === `node_modules/${name}` && declared.has(name)) changed.add(name);
    else transitive.add(name);
  }
  const direct = [...changed].filter((name) => declared.has(name)).sort();
  for (const name of changed) if (!declared.has(name)) transitive.add(name);
  const otherFields = changedKeys(pkgBefore, pkgAfter).filter((field) => field !== "version" && !DEPENDENCY_FIELDS.includes(field) && field !== "overrides");
  return { direct, transitive: [...transitive].filter((name) => !direct.includes(name)).sort(), otherFields: otherFields.sort() };
}

export function isSpec(file) {
  return /^e2e\/[^/]+\.spec\.mjs$/.test(file);
}

// Imported paths of one file, relative or root-absolute (served by vite); bare package names are left out.
export function parseImports(source) {
  const found = [];
  for (const { regex, isDynamic } of IMPORT_PATTERNS) {
    for (const match of source.matchAll(regex)) {
      const specifier = match[1].split("?")[0];
      if (specifier.startsWith(".") || specifier.startsWith("/")) found.push({ specifier, isDynamic });
    }
  }
  return found;
}

// Root-absolute paths are the vite dev server's: /e2e/ from the repository, the rest from apps/web and its public/.
export function resolveImport(fromFile, specifier, hasFile) {
  const bases = specifier.startsWith("/")
    ? (specifier.startsWith("/e2e/") ? [specifier.slice(1)] : [`apps/web${specifier}`, `apps/web/public${specifier}`])
    : [path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier))];
  for (const base of bases) {
    for (const candidate of [base, ...CODE_EXTENSIONS.map((ext) => base + ext), `${base}/index.js`, `${base}/index.jsx`]) {
      if (hasFile(candidate)) return candidate;
    }
  }
  return null;
}

// sources: Map of repository path -> text. Returns Map of path -> { staticImports: Set, dynamicImports: Set }.
export function buildGraph(sources) {
  const hasFile = (file) => sources.has(file);
  const graph = new Map();
  for (const [file, source] of sources) {
    const node = { staticImports: new Set(), dynamicImports: new Set() };
    for (const { specifier, isDynamic } of parseImports(source)) {
      const target = resolveImport(file, specifier, hasFile);
      if (target && target !== file) (isDynamic ? node.dynamicImports : node.staticImports).add(target);
    }
    graph.set(file, node);
  }
  return graph;
}

// Files reached from roots; a dynamic import is followed when followDynamic(target) says so.
export function closure(graph, roots, followDynamic = () => true) {
  const seen = new Set(roots);
  const pending = [...roots];
  while (pending.length) {
    const node = graph.get(pending.pop());
    if (!node) continue;
    const next = [...node.staticImports, ...[...node.dynamicImports].filter(followDynamic)];
    for (const file of next) {
      if (seen.has(file)) continue;
      seen.add(file);
      pending.push(file);
    }
  }
  return seen;
}

// What one spec can depend on: its own imports, the test pages it opens, the app with the lazy views it names, and
// the server when it starts one.
export function specDependencies(spec, { sources, graph }) {
  const own = closure(graph, [spec]);
  const text = [...own].filter((file) => file.startsWith("e2e/")).map((file) => sources.get(file) || "").join("\n");
  const files = new Set(own);
  const pages = [...text.matchAll(/\/e2e\/([\w.-]+\.html)/g)].map((match) => `e2e/${match[1]}`).filter((file) => sources.has(file));
  for (const file of closure(graph, pages)) files.add(file);
  const prefixes = [...(PREFIX_DEPENDENCIES[spec] || [])];
  const isSiteOnly = Boolean(PREFIX_DEPENDENCIES[spec]);
  const opensApp = !isSiteOnly && (!pages.length || /goto\(\s*(["'`])\/(?!e2e\/)|goto\(\s*`\$\{[^}]+\}\/(?!e2e\/)/.test(text) || own.has(SERVER_HELPER));
  if (opensApp) {
    const followDynamic = (target) => !VIEW_HINTS[target] || VIEW_HINTS[target].test(text);
    for (const file of closure(graph, [APP_ENTRY], followDynamic)) files.add(file);
  }
  if (own.has(SERVER_HELPER)) prefixes.push(...SERVER_PREFIXES);
  return { files, prefixes };
}

// changedFiles: repository paths changed since the base; packageChanges: dependencyChanges() when package.json or
// package-lock.json changed. isStrict: a file no spec is known to read selects all of them. Returns { specs: [...] | "all", reasons: [...] }.
export function selectSpecs(changedFiles, { sources, graph = buildGraph(sources), withSmoke = true, packageChanges, isStrict = false }) {
  const specs = [...sources.keys()].filter(isSpec).sort();
  const reasons = [];
  const trigger = changedFiles.find((file) => FULL_SUITE_TRIGGERS.some((pattern) => pattern.test(file)));
  if (trigger) return { specs: ALL, reasons: [`${trigger} changed: full suite`] };
  const hasPackageFile = changedFiles.some((file) => PACKAGE_FILES.test(file));
  if (hasPackageFile && !packageChanges) return { specs: ALL, reasons: ["package.json or package-lock.json changed and does not parse: full suite"] };
  const dependencies = new Map(specs.map((spec) => [spec, specDependencies(spec, { sources, graph })]));
  const selected = new Set(withSmoke ? SMOKE_SPECS.filter((spec) => sources.has(spec)) : []);
  const pick = (spec, why) => {
    if (!selected.has(spec)) reasons.push(`${spec}: ${why}`);
    selected.add(spec);
  };
  // Smoke specs even with --no-smoke: the change reaches the whole app without one file to follow.
  const smoke = (why) => {
    reasons.push(`${why}: smoke specs`);
    for (const spec of SMOKE_SPECS) if (sources.has(spec)) selected.add(spec);
  };
  const specText = (spec) => [...closure(graph, [spec])].filter((file) => file.startsWith("e2e/")).map((file) => sources.get(file) || "").join("\n");
  const usersOf = (files) => specs.filter((spec) => {
    const { files: reached, prefixes } = dependencies.get(spec);
    return files.some((file) => reached.has(file) || prefixes.some((prefix) => file.startsWith(prefix)));
  });
  for (const name of packageChanges?.direct || []) {
    if (BUILD_TOOL_PACKAGES.some((pattern) => pattern.test(name))) {
      smoke(`${name} changed, build tooling: build, checks and bundle budget cover it`);
      continue;
    }
    if (TEST_RUNNER_PACKAGES.some((pattern) => pattern.test(name))) {
      smoke(`${name} changed, the test runner: every project of the Playwright config`);
      continue;
    }
    // Unit test files are not loaded by any spec, even under a server prefix.
    const importers = [...sources.keys()].filter((file) => !UNIT_TEST.test(file) && parseBareImports(sources.get(file) || "").has(name)).sort();
    const hint = Object.entries(PACKAGE_HINTS).find(([prefix]) => name.startsWith(prefix))?.[1];
    const users = usersOf(importers).filter((spec) => !hint || hint.test(specText(spec)));
    smoke(`${name} changed${hint ? ` (specs naming ${hint.source})` : ""}`);
    if (!users.length) reasons.push(`  ${name}: ${importers.length ? `imported by ${importers.join(", ")}, reached by no spec` : "imported by no app, server, site or test file"}`);
    for (const spec of users) pick(spec, `${name} changed, imported by ${importers.filter((file) => usersOf([file]).includes(spec)).join(", ")}`);
  }
  if (packageChanges?.transitive.length) smoke(`${packageChanges.transitive.length} transitive packages changed in the lockfile (${packageChanges.transitive.slice(0, 5).join(", ")}${packageChanges.transitive.length > 5 ? ", ..." : ""})`);
  if (packageChanges?.otherFields.length) smoke(`package.json ${packageChanges.otherFields.join(", ")} changed: build, checks and unit tests cover it`);
  for (const file of changedFiles) {
    if (PACKAGE_FILES.test(file)) continue;
    if (BUILD_ONLY_FILES.some((pattern) => pattern.test(file))) {
      smoke(`${file} changed, build configuration: build, checks and bundle budget cover it`);
      continue;
    }
    if (isSpec(file)) {
      if (sources.has(file)) pick(file, "changed");
      continue;
    }
    const snapshotOf = file.match(/^(e2e\/[^/]+\.spec\.mjs)-snapshots\//)?.[1];
    if (snapshotOf) {
      if (sources.has(snapshotOf)) pick(snapshotOf, `${file} changed`);
      continue;
    }
    const users = specs.filter((spec) => {
      const { files, prefixes } = dependencies.get(spec);
      return files.has(file) || prefixes.some((prefix) => file.startsWith(prefix));
    });
    if (file.startsWith("e2e/") && !file.endsWith(".html") && !file.endsWith(".jsx")) {
      // Helpers and data: shared ones or unknown ones run everything; others run the specs that use or name them.
      const named = users.length ? users : specs.filter((spec) => (sources.get(spec) || "").includes(path.posix.basename(file)) || (sources.get(spec) || "").includes(path.posix.basename(path.posix.dirname(file))));
      if (!named.length || named.length > specs.length * SHARED_HELPER_SHARE) return { specs: ALL, reasons: [`${file} changed, used by ${named.length || "unknown"} specs: full suite`] };
      for (const spec of named) pick(spec, `uses ${file}`);
      continue;
    }
    if (isStrict && !users.length && !INERT_FILES.some((pattern) => pattern.test(file))) return { specs: ALL, reasons: [`${file} changed, read by unknown specs: full suite`] };
    for (const spec of users) pick(spec, `depends on ${file}`);
  }
  return { specs: [...selected].sort(), reasons };
}

// --- Command line -----------------------------------------------------------

function readSources(root) {
  const files = fs.globSync(["apps/**/*.{js,jsx,mjs,cjs,css,html}", "e2e/**/*.{js,jsx,mjs,css,html}", "packages/**/*.{js,mjs}", "scripts/build-site*.{js,mjs}"], {
    cwd: root,
    exclude: (file) => /(^|\/)(node_modules|dist|dist-site|\.data)(\/|$)/.test(String(file)),
  });
  const sources = new Map(files.map((file) => [file.split(path.sep).join("/"), fs.readFileSync(path.join(root, file), "utf8")]));
  for (const file of fs.globSync("e2e/**/*", { cwd: root })) {
    const key = file.split(path.sep).join("/");
    if (!sources.has(key) && fs.statSync(path.join(root, file)).isFile()) sources.set(key, "");
  }
  return sources;
}

// Every change bumps the version in package.json and package-lock.json: that alone selects nothing.
export function isVersionOnlyChange(before, after) {
  const strip = (text) => {
    const json = JSON.parse(text);
    delete json.version;
    if (json.packages?.[""]) delete json.packages[""].version;
    return JSON.stringify(json);
  };
  try {
    return strip(before) === strip(after);
  } catch {
    return false;
  }
}

function showFile(root, revision, file) {
  try {
    return execFileSync("git", ["-C", root, "show", `${revision}:${file}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch {
    return null;
  }
}

function optionValue(args, name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

function main(args) {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const base = optionValue(args, "--base", "origin/main");
  const head = optionValue(args, "--head", "HEAD");
  const isDirect = args.includes("--direct");
  const mergeBase = isDirect ? base : execFileSync("git", ["-C", root, "merge-base", base, head], { encoding: "utf8" }).trim();
  const changed = execFileSync("git", ["-C", root, "diff", "--name-only", "--no-renames", `${base}${isDirect ? ".." : "..."}${head}`], { encoding: "utf8" }).split("\n").filter(Boolean)
    .filter((file) => !PACKAGE_FILES.test(file) || !isVersionOnlyChange(showFile(root, mergeBase, file) ?? "", showFile(root, head, file) ?? ""));
  const packageChanges = changed.some((file) => PACKAGE_FILES.test(file))
    ? dependencyChanges(
      { packageJson: showFile(root, mergeBase, "package.json"), lock: showFile(root, mergeBase, "package-lock.json") },
      { packageJson: showFile(root, head, "package.json"), lock: showFile(root, head, "package-lock.json") },
    )
    : undefined;
  const { specs, reasons } = selectSpecs(changed, { sources: readSources(root), withSmoke: !args.includes("--no-smoke"), packageChanges, isStrict: isDirect });
  const count = specs === ALL ? "all" : `${specs.length}`;
  console.error(`affected-specs: ${changed.length} files changed since ${base.slice(0, 12)}, ${count} specs`);
  if (args.includes("--explain")) for (const reason of reasons) console.error(`  ${reason}`);
  process.stdout.write(specs === ALL ? `${ALL}\n` : specs.map((spec) => `${spec}\n`).join(""));
}

if (isMainScript(import.meta.url)) main(process.argv.slice(2));
