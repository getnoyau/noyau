#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// The few specs of the area a branch touches, for its author to run before the branch joins a batch (docs/merge-queue.md):
// node scripts/domain-specs.mjs [--base <ref>] [--head <ref>]. One spec per line on stdout, the command to send and what has no spec on stderr.
// scripts/affected-specs.mjs answers another question: everything a change can reach, over 100 specs for any server file. The batch's proof runs those.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { INERT_FILES, isSpec, parseImports, resolveImport } from "./affected-specs.mjs";
import { isMainScript } from "./main-script.mjs";

// Specs that guard an area without carrying its name. Add a line when a batch goes red on a spec its author could not guess.
export const AREAS = [
  { files: /^apps\/(server|web\/src)\/screen-control\//, specs: ["comment-own-answers", "comment-account-lease", "comment-log", "useful-comments", "screen-control-live"] },
];
// A helper that more specs than this import belongs to no area.
const MOST_IMPORTERS = 12;
// Names too common to point at a spec.
const COMMON = new Set(["admin", "app", "apps", "bin", "client", "common", "config", "constants", "conversation", "design", "fixtures", "helpers", "hooks", "http", "index", "lib", "locales", "main", "manager", "mobile", "model", "packages", "platform", "routes", "scripts", "server", "service", "session", "sessions", "shared", "shell", "src", "state", "store", "styles", "system", "systems", "test", "test-support", "types", "ui", "utils", "view", "views", "web"]);

const wordsOf = (file) => path.posix.basename(file).replace(/\..*$/, "").toLowerCase();
const isIn = (name, other) => `-${other}-`.includes(`-${name}-`);
// "screen-control" and "screen-control-live", either way round; a name of one word has to be the first of the other.
const isSameArea = (name, spec) => !COMMON.has(name) && (name.includes("-") ? isIn(name, spec) || (spec.includes("-") && isIn(spec, name)) : name === spec || spec.startsWith(`${name}-`));

/** changedFiles: repository paths; sources: Map of spec path -> text. Returns { specs, unknown }: unknown files have no spec of their own. */
export function domainSpecs(changedFiles, { sources, hasFile = () => false }) {
  const all = [...sources.keys()].sort();
  const specs = new Set();
  const unknown = [];
  for (const file of changedFiles) {
    if (INERT_FILES.some((pattern) => pattern.test(file))) continue;
    const names = [wordsOf(file), path.posix.basename(path.posix.dirname(file)).toLowerCase()];
    const declared = AREAS.filter((area) => area.files.test(file)).flatMap((area) => area.specs.map((name) => `e2e/${name}.spec.mjs`));
    const importers = all.filter((spec) => parseImports(sources.get(spec)).some(({ specifier }) => resolveImport(spec, specifier, hasFile) === file));
    const found = all.filter((spec) => spec === file || declared.includes(spec) || names.some((name) => isSameArea(name, wordsOf(spec))) || (importers.length <= MOST_IMPORTERS && importers.includes(spec)));
    for (const spec of found) specs.add(spec);
    if (!found.length && /\.(c|m)?(jsx?|css)$/.test(file)) unknown.push(file);
  }
  return { specs: [...specs].sort(), unknown };
}

function main(args) {
  const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const changed = execFileSync("git", ["-C", root, "diff", "--name-only", "--no-renames", "--diff-filter=d", `${option("--base", "origin/main")}...${option("--head", "HEAD")}`], { encoding: "utf8" }).split("\n").filter(Boolean);
  const files = fs.readdirSync(path.join(root, "e2e")).map((name) => `e2e/${name}`).filter(isSpec);
  const { specs, unknown } = domainSpecs(changed, { sources: new Map(files.map((file) => [file, fs.readFileSync(path.join(root, file), "utf8")])), hasFile: (file) => fs.existsSync(path.join(root, file)) });
  for (const file of unknown) console.error(`no spec of its own for ${file}: choose in node scripts/affected-specs.mjs --explain`);
  if (specs.length) console.error(`${specs.length} specs, in your folder on the test machine: node scripts/suites.mjs shell --light 'cd ~/ci-<branch> && PW_PORT=45xx npx playwright test ${specs.join(" ")} --workers=2'`);
  process.stdout.write(specs.map((spec) => `${spec}\n`).join(""));
}

if (isMainScript(import.meta.url)) main(process.argv.slice(2));
