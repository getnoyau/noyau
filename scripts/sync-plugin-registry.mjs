#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Snapshots the signed plugin registry for the site's /plugins page: verifies index.json.sig, then reads each
// latest release's manifest and icon at its pinned commit. Usage: node scripts/sync-plugin-registry.mjs [--check]
import fs from "node:fs/promises";
import path from "node:path";
import { contributionFeatures, summarizeContributes } from "../apps/server/plugins/installer.js";
import { OFFICIAL_SOURCE, fetchRegistryIndex, registryListing, registryRelease, verifyRegistryIndex } from "../apps/server/plugins/registry.js";
import { pluginTypes } from "../apps/web/src/plugins/catalog-model.js";
import { permissionInfo, validateManifest } from "../packages/shared/plugin-manifest.js";
import { isMainScript } from "./main-script.mjs";

const root = path.resolve(import.meta.dirname, "..");
export const SNAPSHOT = path.join(root, "apps/site/plugins-registry.json");

// The site inlines icons so they follow the theme colour: only plain shapes with plain attribute values survive.
const ICON_TAGS = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
const ICON_ATTRS = new Set(["xmlns", "viewBox", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "points", "opacity", "transform"]);
export function safeIcon(svg) {
  const text = String(svg || "").trim();
  if (!text.startsWith("<svg") || text.length > 8_000) return null;
  const out = [];
  const token = /<\/([a-z]+)\s*>|<([a-z]+)((?:\s+[a-zA-Z-]+="[^"<>]*")*)\s*(\/?)>|([^<]+)/gy;
  let match;
  while ((match = token.exec(text))) {
    const [, close, open, attrs = "", selfClose, between] = match;
    if (between !== undefined) { if (between.trim()) return null; continue; }
    const tag = close || open;
    if (!ICON_TAGS.has(tag)) return null;
    if (close) { out.push(`</${tag}>`); continue; }
    const kept = [];
    for (const [, name, value] of attrs.matchAll(/\s+([a-zA-Z-]+)="([^"]*)"/g)) {
      if (!ICON_ATTRS.has(name) || !/^[-\w.,#% ():/]*$/.test(value) || (name !== "xmlns" && /:/.test(value)) || /url|script/i.test(value)) return null;
      kept.push(` ${name}="${value}"`);
    }
    out.push(`<${tag}${kept.join("")}${selfClose ? "/" : ""}>`);
  }
  // Rebuilt from allowed tokens only: anything the tokenizer stops at is dropped, never copied.
  return out[0]?.startsWith("<svg") && out.at(-1) === "</svg>" ? out.join("") : null;
}

function rawUrl(git, commit, file) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(git);
  return match ? `https://raw.githubusercontent.com/${match[1]}/${commit}/${file}` : null;
}

async function fetchText(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}

export async function buildSnapshot({ fetchImpl = fetch, publicKey } = {}) {
  const { index, signature } = await fetchRegistryIndex({ fetchImpl });
  const verified = verifyRegistryIndex(index, signature, publicKey ? { publicKey } : undefined);
  const plugins = [];
  for (const entry of registryListing(verified)) {
    const release = registryRelease(verified, entry.id);
    const manifestUrl = rawUrl(release.git, release.commit, "noyau-plugin.json");
    const { ok, manifest, errors } = validateManifest(JSON.parse(await fetchText(manifestUrl, fetchImpl)), { official: OFFICIAL_SOURCE.test(release.git) });
    if (!ok || manifest.id !== entry.id || manifest.version !== entry.version) throw new Error(`${entry.id}: manifest at ${release.commit} does not match the registry (${errors.join(" ")})`);
    const icon = manifest.icon?.endsWith(".svg") ? safeIcon(await fetchText(rawUrl(release.git, release.commit, manifest.icon), fetchImpl).catch(() => "")) : null;
    plugins.push({
      ...entry, commit: release.commit, author: manifest.author?.name || null,
      permissions: entry.permissions.map((permission) => permissionInfo(permission) || { id: permission, label: permission, risk: "high" }),
      types: pluginTypes(summarizeContributes(manifest.contributes)), features: contributionFeatures(manifest.contributes), icon,
    });
  }
  return { source: "https://github.com/getnoyau/noyau-plugins", plugins };
}

if (isMainScript(import.meta.url)) {
  const next = `${JSON.stringify(await buildSnapshot(), null, 2)}\n`;
  const current = await fs.readFile(SNAPSHOT, "utf8").catch(() => "");
  if (process.argv.includes("--check")) {
    if (current !== next) { console.error("apps/site/plugins-registry.json is out of date: run node scripts/sync-plugin-registry.mjs"); process.exit(1); }
  } else {
    await fs.writeFile(SNAPSHOT, next);
  }
  console.log(`${JSON.parse(next).plugins.length} signed plugin(s)${current === next ? ", unchanged" : ""}.`);
}
