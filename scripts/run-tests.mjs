#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// npm test: node --test with a TMPDIR specific to the run, deleted at the end (tests left thousands of folders in /tmp).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { memoryBoundCommand } from "./memory-bound.mjs";
import { isRunTmpDir } from "./suites-tmp.mjs";

// Node's default test patterns, minus packages/plugin-kit/ (separate repositories, tested by test/plugin-kit.test.js)
// and test/journey/ (Playwright specs run against a real install by test/journey/run.sh).
const PATTERNS = ["**/*.test.{cjs,mjs,js}", "**/*-test.{cjs,mjs,js}", "**/*_test.{cjs,mjs,js}", "**/test-*.{cjs,mjs,js}", "**/test.{cjs,mjs,js}", "**/test/**/*.{cjs,mjs,js}"];
const files = () => [...new Set(PATTERNS.flatMap((pattern) => fs.globSync(pattern, { exclude: (file) => /(^|\/)(node_modules|plugin-kit)(\/|$)/.test(String(file)) })))].filter((file) => !file.startsWith(`test${path.sep}journey${path.sep}`)).sort();
const args = process.argv.slice(2);
const nodeFlags = args.filter((arg) => arg === "--experimental-test-coverage" || /^--test-(coverage-|concurrency=)/.test(arg));
const testArgs = args.filter((arg) => !nodeFlags.includes(arg));
// A file that never exits (a server or socket left open by a failed teardown) is stopped and reported by name,
// instead of holding the run and the machine's test lock forever. Far above the slowest file.
const FILE_TIMEOUT_MS = 5 * 60_000;
// A suite or gate already gave this run its own folder: one more level would make socket paths too long.
const hasOwnTmp = isRunTmpDir(os.tmpdir());
const tmp = hasOwnTmp ? os.tmpdir() : fs.mkdtempSync(path.join(os.tmpdir(), "noyau-test-run-"));
const command = memoryBoundCommand([process.execPath, ...nodeFlags, "--test", `--test-timeout=${FILE_TIMEOUT_MS}`, ...(testArgs.length || !fs.globSync ? testArgs : files())]);
// Several agents share this machine: full suites wait their turn (flock), or timing tests fail under the combined load.
const queued = !testArgs.length && process.env.NOYAU_TEST_QUEUE !== "0" && spawnSync("flock", ["--version"]).status === 0;
const lock = path.join(hasOwnTmp ? path.dirname(tmp) : os.tmpdir(), "noyau-npm-test.lock");
if (queued && spawnSync("flock", ["-n", lock, "true"]).status !== 0) console.error("npm test: another suite is running on this machine, waiting for its turn…");
const result = queued ? spawnSync("flock", [lock, ...command], { stdio: "inherit", env: { ...process.env, TMPDIR: tmp } }) : spawnSync(command[0], command.slice(1), { stdio: "inherit", env: { ...process.env, TMPDIR: tmp } });
if (!hasOwnTmp) fs.rmSync(tmp, { recursive: true, force: true });
process.exit(result.status ?? 1);
