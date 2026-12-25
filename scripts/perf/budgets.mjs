#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// CI performance budgets (scripts/perf/budgets.json): lazy view bundles, server start time, demo page heap, site homepage heap.
// node scripts/perf/budgets.mjs [--only bundles,server,demo,site] [--update] [--dist dist] [--site dist-site]
// Run after `npm run build -- --manifest`. --update writes the measured values: commit it only when a growth is deliberate.
// "enforce": false in budgets.json turns a budget's failures into CI warnings.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { isMainScript } from "../main-script.mjs";

const budgetFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "budgets.json");
// Chunks smaller than this are not budgeted: 5 % of a few kilobytes is noise.
const MIN_BUDGETED_GZIP_BYTES = 10_000;
// A growth under this many bytes never fails, whatever the percentage.
const ABSOLUTE_SLACK_BYTES = 1_000;

/**
 * Gzip size of what opening each lazy view (dynamic import of apps/web/src) adds on top of the first paint.
 * @param {string} dir Vite output with .vite/manifest.json
 * @returns {Record<string, number>} source path (or chunk:name) → added gzip bytes
 */
export function lazyViewSizes(dir) {
  const manifestPath = path.join(dir, ".vite/manifest.json");
  if (!fs.existsSync(manifestPath)) throw new Error(`No Vite manifest in ${dir}: run \`npm run build -- --manifest\` first`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const closure = (keys) => {
    const seen = new Set();
    const visit = (key) => {
      if (seen.has(key)) return;
      if (!manifest[key]) throw new Error(`Missing manifest entry: ${key}`);
      seen.add(key);
      for (const dependency of manifest[key].imports || []) visit(dependency);
    };
    keys.forEach(visit);
    return seen;
  };
  const filesOf = (keys) => new Set([...keys].flatMap((key) => [manifest[key].file, ...(manifest[key].css || [])]).filter((file) => /\.(js|css)$/.test(file)));
  const gzipCache = new Map();
  const gzip = (file) => {
    if (!gzipCache.has(file)) gzipCache.set(file, gzipSync(fs.readFileSync(path.join(dir, file)), { level: 9 }).length);
    return gzipCache.get(file);
  };
  const initialFiles = filesOf(closure(Object.keys(manifest).filter((key) => manifest[key].isEntry)));
  /** @type {Record<string, number>} */
  const sizes = {};
  for (const key of Object.keys(manifest).filter((item) => manifest[item].isDynamicEntry && !item.includes("node_modules")).sort()) {
    // Shared chunks are keyed by their file name, hash included: name them by their chunk name instead.
    const label = key.startsWith("_") ? `chunk:${manifest[key].name}` : key;
    sizes[label] = [...filesOf(closure([key]))].filter((file) => !initialFiles.has(file)).reduce((total, file) => total + gzip(file), 0);
  }
  return sizes;
}

/**
 * @param {Record<string, number>} actual
 * @param {{ tolerance: number, views: Record<string, number> }} budget
 * @returns {string[]} problems
 */
export function checkViews(actual, budget) {
  const problems = [];
  for (const [key, bytes] of Object.entries(actual)) {
    const allowed = budget.views[key];
    if (allowed === undefined) {
      if (bytes >= MIN_BUDGETED_GZIP_BYTES) problems.push(`${key}: new lazy view of ${kb(bytes)} gzip has no budget (run with --update)`);
      continue;
    }
    if (bytes > allowed * (1 + budget.tolerance) && bytes - allowed > ABSOLUTE_SLACK_BYTES) problems.push(`${key}: ${kb(bytes)} gzip, budget ${kb(allowed)} (+${Math.round((bytes / allowed - 1) * 100)} %)`);
  }
  return problems;
}

/**
 * @param {number} actual
 * @param {{ budget: number, tolerance: number }} limit
 */
export function overCeiling(actual, limit) {
  return actual > limit.budget * (1 + limit.tolerance);
}

function kb(bytes) { return `${(bytes / 1000).toFixed(1)} kB`; }

async function serverStartMs() {
  const { startIsolatedNoyau } = await import("../../e2e/isolated-noyau.mjs");
  const samples = [];
  // Best of two: the first start also warms the disk cache.
  for (let run = 0; run < 2; run++) {
    const started = performance.now();
    const server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 3600\n" });
    samples.push(Math.round(performance.now() - started));
    await server.stop();
  }
  return Math.min(...samples);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

/** @param {string} dir */
function staticServer(dir) {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url || "/", "http://localhost").pathname);
    let file = path.join(dir, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!file.startsWith(dir)) return response.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      if (path.extname(pathname)) return response.writeHead(404).end();
      file = path.join(dir, "index.html");
    }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/**
 * JS heap of a page after it settles and a forced garbage collection.
 * @param {string} dir static files
 * @param {string} route
 */
async function pageHeapBytes(dir, route) {
  const { chromium } = await import("playwright");
  const server = /** @type {http.Server} */ (await staticServer(path.resolve(dir)));
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block", locale: "en-US" });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await page.goto(`http://127.0.0.1:${address.port}${route}`, { waitUntil: "load", timeout: 120_000 });
    await page.waitForTimeout(5000);
    await cdp.send("HeapProfiler.enable");
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    return usedSize;
  } finally {
    await browser.close();
    server.close();
  }
}

if (isMainScript(import.meta.url)) {
  const option = (name, fallback) => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : fallback; };
  const only = option("--only", "bundles,server,demo").split(",");
  const update = process.argv.includes("--update");
  const budgets = JSON.parse(fs.readFileSync(budgetFile, "utf8"));
  const problems = [];
  // A budget with "enforce": false only warns: new budgets start that way until public runners confirm their values.
  const warnings = [];
  if (only.includes("bundles")) {
    const views = lazyViewSizes(path.resolve(option("--dist", "dist")));
    const found = checkViews(views, budgets.lazyViews);
    console.log(`Lazy views: ${Object.keys(views).length} measured, ${found.length} over budget.`);
    (budgets.lazyViews.enforce === false ? warnings : problems).push(...found);
    if (update) budgets.lazyViews.views = Object.fromEntries(Object.entries(views).filter(([, bytes]) => bytes >= MIN_BUDGETED_GZIP_BYTES));
  }
  const ceiling = async (name, label, measure, format) => {
    const actual = await measure();
    console.log(`${label}: ${format(actual)} (budget ${format(budgets[name].budget)}, tolerance ${Math.round(budgets[name].tolerance * 100)} %)`);
    if (overCeiling(actual, budgets[name])) (budgets[name].enforce === false ? warnings : problems).push(`${label}: ${format(actual)} over ${format(budgets[name].budget * (1 + budgets[name].tolerance))}`);
    // Start time depends on the machine: its budget is set by hand from CI runner numbers, never from a local run.
    if (update && name !== "serverStartMs") budgets[name].budget = actual;
  };
  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  if (only.includes("server")) await ceiling("serverStartMs", "Server start", serverStartMs, (ms) => `${Math.round(ms)} ms`);
  if (only.includes("demo")) await ceiling("demoHeapBytes", "Demo page heap", () => pageHeapBytes(option("--dist", "dist"), "/?demo=1"), mb);
  if (only.includes("site")) await ceiling("siteHeapBytes", "Site homepage heap", () => pageHeapBytes(option("--site", "dist-site"), "/"), mb);
  for (const warning of warnings) console.log(`::warning title=Performance budget (warn-only)::${warning}`);
  if (update) {
    fs.writeFileSync(budgetFile, `${JSON.stringify(budgets, null, 2)}\n`);
    console.log(`Budgets written to ${path.relative(process.cwd(), budgetFile)}.`);
  } else if (problems.length) {
    console.error(`Over budget:\n  ${problems.join("\n  ")}\nLoad the new code on demand, or run with --update and commit scripts/perf/budgets.json deliberately.`);
    process.exit(1);
  }
}
