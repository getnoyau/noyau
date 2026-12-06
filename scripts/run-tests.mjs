#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// npm test: node --test with a TMPDIR specific to the run, deleted at the end (tests left thousands of folders in /tmp).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { memoryBoundCommand } from "./memory-bound.mjs";

// Node's default test patterns, minus packages/plugin-kit/: those are the sources of separate repositories, tested with their own dependencies by test/plugin-kit.test.js.
const PATTERNS = ["**/*.test.{cjs,mjs,js}", "**/*-test.{cjs,mjs,js}", "**/*_test.{cjs,mjs,js}", "**/test-*.{cjs,mjs,js}", "**/test.{cjs,mjs,js}", "**/test/**/*.{cjs,mjs,js}"];
const files = () => [...new Set(PATTERNS.flatMap((pattern) => fs.globSync(pattern, { exclude: (file) => /(^|\/)(node_modules|plugin-kit)(\/|$)/.test(String(file)) })))].sort();
const args = process.argv.slice(2);
const nodeFlags = args.filter((arg) => arg === "--experimental-test-coverage" || arg.startsWith("--test-coverage-"));
const testArgs = args.filter((arg) => !nodeFlags.includes(arg));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-test-run-"));
const command = memoryBoundCommand([process.execPath, ...nodeFlags, "--test", ...(testArgs.length || !fs.globSync ? testArgs : files())]);
// Several agents share this machine: full suites wait their turn (flock), or timing tests fail under the combined load.
const queued = !testArgs.length && process.env.NOYAU_TEST_QUEUE !== "0" && spawnSync("flock", ["--version"]).status === 0;
const lock = path.join(os.tmpdir(), "noyau-npm-test.lock");
if (queued && spawnSync("flock", ["-n", lock, "true"]).status !== 0) console.error("npm test: another suite is running on this machine, waiting for its turn…");
const result = queued ? spawnSync("flock", [lock, ...command], { stdio: "inherit", env: { ...process.env, TMPDIR: tmp } }) : spawnSync(command[0], command.slice(1), { stdio: "inherit", env: { ...process.env, TMPDIR: tmp } });
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(result.status ?? 1);
