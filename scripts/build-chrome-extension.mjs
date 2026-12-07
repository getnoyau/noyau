#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Packs apps/chrome-extension into dist/noyau-chrome-<version>.zip for the Chrome Web Store (no bundler: the sources ship as written).
// Usage: node scripts/build-chrome-extension.mjs [--out <dir>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "apps/chrome-extension");
const outArg = process.argv.indexOf("--out");
const outDir = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : path.join(root, "dist");
// Only what the browser loads: tests, store material and docs stay out of the package.
const SHIPPED = ["manifest.json", "icons", "src"];
const FIXED_DATE = new Date("2026-01-01T00:00:00Z"); // same bytes for the same sources

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : [full];
  });
}

const manifest = JSON.parse(fs.readFileSync(path.join(source, "manifest.json"), "utf8"));
const zip = new JSZip();
const shipped = SHIPPED.flatMap((entry) => {
  const full = path.join(source, entry);
  return fs.statSync(full).isDirectory() ? files(full) : [full];
}).sort();
for (const file of shipped) zip.file(path.relative(source, file).split(path.sep).join("/"), fs.readFileSync(file), { date: FIXED_DATE, createFolders: false });
fs.mkdirSync(outDir, { recursive: true });
const target = path.join(outDir, `noyau-chrome-${manifest.version}.zip`);
fs.writeFileSync(target, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } }));
console.log(`${path.relative(root, target)} (${shipped.length} files, ${(fs.statSync(target).size / 1024).toFixed(1)} KB)`);
