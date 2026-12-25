#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// ESLint with real-error rules only (eslint.config.js).
//   node scripts/lint.mjs            the whole repository (CI)
//   node scripts/lint.mjs --changed  only files changed against origin/main, staged or not, plus new files (hooks)
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainScript } from "./main-script.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LINTED = /\.(js|mjs|cjs|jsx)$/;

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);

export function changedFiles() {
  const base = git("merge-base", "HEAD", "origin/main")[0] || "HEAD";
  const files = [...git("diff", "--name-only", "--diff-filter=ACMR", base), ...git("ls-files", "--others", "--exclude-standard")];
  return [...new Set(files)].filter((file) => LINTED.test(file) && fs.existsSync(path.join(ROOT, file)));
}

if (isMainScript(import.meta.url)) {
  const changed = process.argv.includes("--changed");
  const targets = changed ? changedFiles() : ["."];
  if (!targets.length) {
    console.log("lint: no changed JavaScript files.");
    process.exit(0);
  }
  const eslint = path.join(ROOT, "node_modules", "eslint", "bin", "eslint.js");
  // Files outside the linted areas are ignored by the config: no warning for them.
  const result = spawnSync(process.execPath, [eslint, "--no-warn-ignored", "--cache", "--cache-location", "node_modules/.cache/eslint/", ...targets], { cwd: ROOT, stdio: "inherit" });
  if (result.status === 0) console.log(`lint: ${changed ? `${targets.length} changed files` : "repository"} clean.`);
  process.exit(result.status ?? 1);
}
