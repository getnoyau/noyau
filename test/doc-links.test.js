// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DOC_GROUPS } from "../apps/site/docs/manifest.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The export tool is private: in the public repository every file present is public.
const exporter = path.join(root, "scripts/publish-public.mjs");
const { EXCLUDES } = fs.existsSync(exporter) ? await import(exporter) : { EXCLUDES: [] };
const isPrivate = (file) => EXCLUDES.some(({ path: rel }) => file === rel || file.startsWith(rel.endsWith("/") ? rel : `${rel}/`));
const isPublished = (file) => !isPrivate(file.replace(/\/$/, "")) && !isPrivate(file) && fs.existsSync(path.join(root, file));

const markdownIn = (dir, recursive) => fs.readdirSync(path.join(root, dir), { recursive })
  .map((name) => path.posix.join(dir, String(name).split(path.sep).join("/")))
  .filter((file) => file.endsWith(".md") && !isPrivate(file));

const REPO_FILE = /^https:\/\/(?:github\.com\/getnoyau\/noyau\/(?:blob|tree|raw)|raw\.githubusercontent\.com\/getnoyau\/noyau)\/main\/([^?#]+)/;

const SITE_SLUGS = new Set(DOC_GROUPS.flatMap((group) => group.pages.map((page) => page.slug)));

function brokenLinks(file, { base = path.posix.dirname(file), onSite = false } = {}) {
  const text = fs.readFileSync(path.join(root, file), "utf8").replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const links = [...text.matchAll(/\]\(\s*<?([^)\s>]+)|(?:href|src|srcset)="([^"]+)"/g)].map((match) => match[1] || match[2]);
  return links.filter((link) => {
    const inRepo = REPO_FILE.exec(link);
    if (!inRepo && /^([a-z][a-z+.-]*:|#|\/\/)/i.test(link)) return false;
    const target = inRepo ? inRepo[1] : path.posix.join(base, decodeURI(link.split(/[?#]/)[0]));
    const linked = path.posix.normalize(target);
    // The site sends a link to docs/<slug>.md to its own page (resolveLink in scripts/build-site.mjs).
    if (onSite && SITE_SLUGS.has(/^docs\/([\w-]+)\.md$/.exec(linked)?.[1])) return false;
    return !isPublished(linked);
  }).map((link) => `${file}: ${link}`);
}

test("links of the README, community files and docs lead to published files", () => {
  const files = [...markdownIn(".", false), ...markdownIn(".github", false), ...markdownIn("docs", true)];
  assert.ok(files.includes("README.md") && files.includes("docs/legal/CLA.md"));
  assert.deepEqual(files.flatMap((file) => brokenLinks(file)), []);
});

test("links of the documentation pages of the site lead to published files", () => {
  const sources = DOC_GROUPS.flatMap((group) => group.pages).flatMap((page) => [page.en, page.fr]).filter((doc) => fs.existsSync(path.join(root, doc.src)));
  assert.deepEqual([...new Set(sources.flatMap((doc) => brokenLinks(doc.src, { base: doc.base || ".", onSite: true })))], []);
});

test("repository files linked by the site's own templates are published", () => {
  const template = fs.readFileSync(path.join(root, "scripts/build-site.mjs"), "utf8");
  const targets = [...template.matchAll(/\$\{REPO\}\/(?:blob|tree)\/main\/([\w./-]+)(?=")/g)].map((match) => match[1]);
  assert.ok(targets.includes("LICENSE"));
  assert.deepEqual(targets.filter((target) => !isPublished(target)), []);
});
