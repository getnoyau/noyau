#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Which e2e specs a change can break: files changed since a base commit -> spec paths, one per line on stdout.
// The single line "all" asks for the full suite. Reasons go to stderr. Used by the automatic suites on branches and
// by the merge queue: node scripts/affected-specs.mjs --base <sha> [--head <ref>] [--no-smoke] [--explain]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const ALL = "all";
// Always run, whatever changed: a quick pass over login, the home screen and a conversation.
export const SMOKE_SPECS = ["e2e/a11y-smoke.spec.mjs", "e2e/login-screen.spec.mjs", "e2e/home-empty.spec.mjs"];
// A change here can move every screen or the test setup itself.
export const FULL_SUITE_TRIGGERS = [
  /^package(-lock)?\.json$/,
  /^playwright\.config\.mjs$/,
  /^vite\.config\.js$/,
  /^apps\/web\/index\.html$/,
  /^apps\/web\/public\/(theme-boot|boot-fallback)\.js$/,
  /^apps\/web\/src\/design\/(tokens|themes|theme-light|theme-neutral)\.css$/,
  /^e2e\/quarantine\.mjs$/,
];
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

// changedFiles: repository paths changed since the base. Returns { specs: [...] | "all", reasons: [...] }.
export function selectSpecs(changedFiles, { sources, graph = buildGraph(sources), withSmoke = true }) {
  const specs = [...sources.keys()].filter(isSpec).sort();
  const reasons = [];
  const trigger = changedFiles.find((file) => FULL_SUITE_TRIGGERS.some((pattern) => pattern.test(file)));
  if (trigger) return { specs: ALL, reasons: [`${trigger} changed: full suite`] };
  const dependencies = new Map(specs.map((spec) => [spec, specDependencies(spec, { sources, graph })]));
  const selected = new Set(withSmoke ? SMOKE_SPECS.filter((spec) => sources.has(spec)) : []);
  const pick = (spec, why) => {
    if (!selected.has(spec)) reasons.push(`${spec}: ${why}`);
    selected.add(spec);
  };
  for (const file of changedFiles) {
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
    for (const spec of users) pick(spec, `depends on ${file}`);
  }
  return { specs: [...selected].sort(), reasons };
}

// --- Command line -----------------------------------------------------------

function readSources(root) {
  const files = fs.globSync(["apps/**/*.{js,jsx,mjs,cjs,css,html}", "e2e/**/*.{js,jsx,mjs,css,html}", "packages/**/*.{js,mjs}"], {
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

// Every change bumps the version in package.json and package-lock.json: that alone does not run the full suite.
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
  const mergeBase = execFileSync("git", ["-C", root, "merge-base", base, head], { encoding: "utf8" }).trim();
  const changed = execFileSync("git", ["-C", root, "diff", "--name-only", "--no-renames", `${base}...${head}`], { encoding: "utf8" }).split("\n").filter(Boolean)
    .filter((file) => !/^package(-lock)?\.json$/.test(file) || !isVersionOnlyChange(showFile(root, mergeBase, file) ?? "", showFile(root, head, file) ?? ""));
  const { specs, reasons } = selectSpecs(changed, { sources: readSources(root), withSmoke: !args.includes("--no-smoke") });
  const count = specs === ALL ? "all" : `${specs.length}`;
  console.error(`affected-specs: ${changed.length} files changed since ${base.slice(0, 12)}, ${count} specs`);
  if (args.includes("--explain")) for (const reason of reasons) console.error(`  ${reason}`);
  process.stdout.write(specs === ALL ? `${ALL}\n` : specs.map((spec) => `${spec}\n`).join(""));
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main(process.argv.slice(2));
