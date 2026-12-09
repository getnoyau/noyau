// SPDX-License-Identifier: AGPL-3.0-only
// Writes ui-manifest.json next to a web build: the files of this build only (bundle + apps/web/public/), never the older chunks
// that scripts/build-safe.mjs keeps for open tabs, nor the precompressed .gz/.br copies.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { NATIVE_UI_API_REQUIRED, UI_MANIFEST_FILE, canonicalUiFiles, validUiPath, validateUiManifest } from "../packages/shared/native-ui.js";

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

async function listFiles(dir, prefix = "") {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
  const names = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) names.push(...await listFiles(path.join(dir, entry.name), relative));
    else if (entry.isFile()) names.push(relative);
  }
  return names;
}

export async function writeUiManifest({ outDir, bundleFiles, publicDir, version }) {
  const names = new Set(bundleFiles);
  if (publicDir) for (const name of await listFiles(publicDir)) names.add(name);
  names.delete(UI_MANIFEST_FILE);
  const files = [];
  for (const name of [...names].sort()) {
    // .vite/ holds Vite's own build manifest (vite build --manifest, used by scripts/perf/bundles.mjs): tooling, not UI.
    if (/\.(gz|br|map)$/.test(name) || name.startsWith(".vite/")) continue;
    if (!validUiPath(name)) throw new Error(`ui-manifest: filename not allowed (${name}).`);
    const data = await fs.readFile(path.join(outDir, name));
    files.push({ path: name, sha256: sha256(data), size: data.length });
  }
  const html = await fs.readFile(path.join(outDir, "index.html"), "utf8");
  const entry = html.match(/<script type="module"[^>]*\ssrc="([^"]+)"/)?.[1] || null;
  const manifest = validateUiManifest({ schema: 1, id: sha256(canonicalUiFiles(files)), version, entry, minNativeApi: NATIVE_UI_API_REQUIRED, files });
  await fs.writeFile(path.join(outDir, UI_MANIFEST_FILE), JSON.stringify(manifest) + "\n");
  return manifest;
}

// Vite plugin: only for the "/" base (the GitHub Pages demo under /noyau/ is no app UI).
export function uiManifestPlugin({ version }) {
  let config; const bundleFiles = new Set();
  return {
    name: "noyau-ui-manifest",
    apply: "build",
    configResolved(resolved) { config = resolved; },
    // writeBundle: the final bundle, after Vite drops its CSS-only chunks.
    writeBundle(_options, bundle) { for (const name of Object.keys(bundle)) bundleFiles.add(name); },
    // A failed build still calls closeBundle: skip so the real error is the one reported.
    async closeBundle(error) {
      if (error || config.base !== "/" || config.build.ssr) return;
      const outDir = path.resolve(config.root, config.build.outDir);
      await writeUiManifest({ outDir, bundleFiles: [...bundleFiles], publicDir: config.build.copyPublicDir === false ? null : config.publicDir, version });
    },
  };
}
