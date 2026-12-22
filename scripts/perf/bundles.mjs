#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Run after `npm run build -- --manifest`; report the static dependency closure,
// separately from lazy chunks. Sizes are uncompressed and independently gzipped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export function measureBundles(dir) {
  const manifestPath = path.join(dir, '.vite/manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`No Vite manifest in ${dir}: run \`npm run build -- --manifest\` first`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry);
  if (!entries.length) throw new Error('No entries in Vite manifest');
  const staticKeys = new Set();
  function visit(key) {
    if (staticKeys.has(key)) return;
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing manifest entry: ${key}`);
    staticKeys.add(key);
    for (const dependency of chunk.imports || []) visit(dependency);
  }
  for (const [key] of entries) visit(key);
  function sizes(files) {
    files = [...files];
    let bytes = 0, gzip = 0;
    for (const file of files) {
      const data = fs.readFileSync(path.join(dir, file));
      bytes += data.length;
      gzip += gzipSync(data, { level: 9 }).length;
    }
    return { files: files.length, bytes, gzip };
  }
  const initial = new Set();
  const all = new Set();
  for (const [key, chunk] of Object.entries(manifest)) {
    const files = [chunk.file, ...(chunk.css || [])].filter(Boolean);
    for (const file of files) {
      all.add(file);
      if (staticKeys.has(key)) initial.add(file);
    }
  }
  const chunks = [...all].filter(file => /\.(js|css)$/.test(file)).map(file => ({ file, initial: initial.has(file), ...sizes([file]) })).sort((a, b) => b.bytes - a.bytes);
  // The language table of the first bundle is a dynamic import awaited before the first paint: the heaviest language counts.
  const languageTables = Object.entries(manifest).filter(([key]) => /locales\/\w+\.first\.js$/.test(key)).map(([key, chunk]) => ({ key, ...sizes([chunk.file]) })).sort((a, b) => b.gzip - a.gzip);
  return { languageTable: languageTables[0] || null, entries: entries.map(([key]) => key), initial: sizes([...initial].filter(file => /\.(js|css)$/.test(file))), all: sizes(all), chunks };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(measureBundles(path.resolve(process.argv[2] || 'dist')), null, 2));
}
