#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Type-checks the files that opted in with a leading `// @ts-check` (JSDoc types, no build step).
// Only those files report errors; the modules they import are read for their types but not checked.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainScript } from "./main-script.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCOPES = ["apps/server/**/*.{js,mjs}", "packages/shared/**/*.js", "scripts/**/*.mjs"];
const EXCLUDED = /(^|\/)(node_modules|test-support)\/|\.test\.(js|mjs)$/;
// The public export puts an SPDX license line above it.
const OPT_IN = /^(#![^\n]*\n)?(\/\/ SPDX-[^\n]*\n)?\/\/ @ts-check\b/;

export function optedInFiles(root = ROOT) {
  const files = SCOPES.flatMap((pattern) => fs.globSync(pattern, { cwd: root }));
  return [...new Set(files)].filter((file) => !EXCLUDED.test(file) && OPT_IN.test(fs.readFileSync(path.join(root, file), "utf8"))).sort();
}

if (isMainScript(import.meta.url)) {
  const files = optedInFiles();
  const tsc = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
  const config = path.join(ROOT, "node_modules", ".cache", "noyau-typecheck.tsconfig.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ extends: "../../tsconfig.typecheck.json", include: [], files: files.map((file) => `../../${file}`) }));
  const check = spawnSync(process.execPath, [tsc, "-p", config], { cwd: ROOT, stdio: "inherit" });
  if (check.status === 0) console.log(`typecheck: ${files.length} files clean.`);
  process.exit(check.status ?? 1);
}
