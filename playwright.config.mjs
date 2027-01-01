// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "@playwright/test";
import { readQuarantine, quarantineProjects } from "./e2e/quarantine.mjs";
import { longSpecsFirst } from "./e2e/long-specs.mjs";
import { isSmallRun, orderedSpecs, splitByTest } from "./e2e/ordered-specs.mjs";
import { DEFAULT_SERVICE_WORKERS } from "./e2e/helpers/engines.mjs";
import { enterOfflineGroup } from "./e2e/helpers/offline.mjs";
import { collectGarbageInWorkers } from "./e2e/helpers/collect-garbage.mjs";

await enterOfflineGroup();
// The tools that take the pictures of the README, the site and the stores run with Playwright but are not tests.
const CAPTURES = ["README_CAPTURE", "SITE_CAPTURE", "STORE_CAPTURE"].some((name) => process.env[name]);
// PW_PORT: one port per worktree, so another agent's vite server is not reused.
const port = Number(process.env.PW_PORT) || 4178;
// --bypass-lock: the site suites run a demo server from the same checkout, on its own port.
// Snapshot paths leave out the project and platform: baselines come from the test machine only (docs/ui-quality.md).
// Workers reload this file without the CLI flags, so the main process hands --browser over through the environment.
if (process.argv.some((arg) => arg === "--browser" || arg.startsWith("--browser="))) process.env.PW_BROWSER_FLAG = "1";
if (!process.env.TEST_WORKER_INDEX) process.env.PW_ORDERED = isSmallRun(process.argv) ? JSON.stringify(await orderedSpecs(process.argv)) : "";
const wholeFiles = longSpecsFirst(quarantineProjects(readQuarantine(), { browserName: process.env.PW_BROWSER, browserFlag: process.env.PW_BROWSER_FLAG === "1" }));
const projects = process.env.PW_ORDERED ? splitByTest(wholeFiles, JSON.parse(process.env.PW_ORDERED)) : wholeFiles;
collectGarbageInWorkers();

export default defineConfig({ testDir: "./e2e", testMatch: CAPTURES ? "**/*-capture.mjs" : "**/*.spec.mjs", use: { baseURL: `http://127.0.0.1:${port}`, locale: "fr-FR", serviceWorkers: DEFAULT_SERVICE_WORKERS }, outputDir: ".data/e2e-results", expect: { toHaveScreenshot: { pathTemplate: "{testDir}/{testFileName}-snapshots/{arg}{ext}" } }, reporter: "line", ...(projects ? { projects } : {}), webServer: { command: `npx vite --host 127.0.0.1 --port ${port} --strictPort --bypass-lock`, url: `http://127.0.0.1:${port}/e2e/admin-center.html`, reuseExistingServer: !process.env.PW_PORT } });
