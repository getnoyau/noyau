#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// npm test : node --test avec un TMPDIR propre à la passe, supprimé à la fin (les tests laissaient des milliers de dossiers dans /tmp).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Node's default test patterns, minus plugin-kit/: those are the sources of separate repositories, tested with their own dependencies by test/plugin-kit.test.js.
const PATTERNS = ["**/*.test.{cjs,mjs,js}", "**/*-test.{cjs,mjs,js}", "**/*_test.{cjs,mjs,js}", "**/test-*.{cjs,mjs,js}", "**/test.{cjs,mjs,js}", "**/test/**/*.{cjs,mjs,js}"];
const files = () => [...new Set(PATTERNS.flatMap((pattern) => fs.globSync(pattern, { exclude: (file) => /(^|\/)(node_modules|plugin-kit)(\/|$)/.test(String(file)) })))].sort();
const args = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-test-run-"));
const result = spawnSync(process.execPath, ["--test", ...(args.length || !fs.globSync ? args : files())], { stdio: "inherit", env: { ...process.env, TMPDIR: tmp } });
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(result.status ?? 1);
