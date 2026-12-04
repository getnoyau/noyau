#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// IndexNow submission helper for getnoyau.com (dry-run by default).
// Usage: node scripts/indexnow.mjs [--sitemap dist-site/sitemap.xml] [--submit] [--force] [url...]
import fs from "node:fs";
import path from "node:path";
import { INDEXNOW_KEY, SITE } from "../apps/site/constants.mjs";

const ENDPOINT = "https://api.indexnow.org/IndexNow";
const BATCH = 10000;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const submit = args.includes("--submit");
const force = args.includes("--force");
const sitemapPath = path.resolve(root, option("--sitemap", "dist-site/sitemap.xml"));
const explicitUrls = args.filter((arg, index) => !arg.startsWith("-") && args[index - 1] !== "--sitemap");

function urlsFromSitemap(file) {
  if (!fs.existsSync(file)) throw new Error(`Sitemap not found: ${file}. Run npm run build:site first.`);
  const xml = fs.readFileSync(file, "utf8");
  return [...xml.matchAll(/<loc>(https:\/\/[^<]+)<\/loc>/g)].map((m) => m[1]);
}

const rawUrls = explicitUrls.length ? explicitUrls : urlsFromSitemap(sitemapPath);
const host = new URL(SITE).host;
const urls = [...new Set(rawUrls.filter((raw) => {
  try { return new URL(raw).host === host; } catch { return false; }
}))];

const keyLocation = `${SITE}/${INDEXNOW_KEY}.txt`;
console.log(`IndexNow host: ${host}`);
console.log(`Key location: ${keyLocation}`);
console.log(`URLs queued: ${urls.length}`);

if (!submit) {
  console.log("Dry-run mode (pass --submit once getnoyau.com is public). Sample URLs:");
  for (const u of urls.slice(0, 10)) console.log(`  - ${u}`);
  process.exit(0);
}

if (!force) {
  const check = await fetch(keyLocation, { redirect: "manual" }).catch(() => null);
  const body = check?.ok ? (await check.text()).trim() : "";
  if (body !== INDEXNOW_KEY) {
    console.error(`Aborted: ${keyLocation} did not return the expected IndexNow key (status ${check?.status ?? "network error"}). Pass --force only if intentional.`);
    process.exit(1);
  }
}

for (let i = 0; i < urls.length; i += BATCH) {
  const batch = urls.slice(i, i + BATCH);
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host, key: INDEXNOW_KEY, keyLocation, urlList: batch }),
  });
  const text = await response.text().catch(() => "");
  console.log(`Batch ${Math.floor(i / BATCH) + 1} (${batch.length} URLs): HTTP ${response.status}${text ? ` ${text.slice(0, 200)}` : ""}`);
  if (!response.ok) process.exit(1);
}
