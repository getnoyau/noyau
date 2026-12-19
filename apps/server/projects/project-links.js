// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Finds links to given sites in a project's folder (plugins: ctx.noyau.projects.links). Only the links leave this
// module, never the text around them: no query string, no fragment, no credentials.
import fs from "node:fs/promises";
import path from "node:path";

const SKIPPED_DIRS = new Set(["node_modules", "bower_components", "vendor", "third_party", "dist", "build", "out", "target", "coverage", "pods", "deriveddata", "venv", "__pycache__", "tmp", "logs", "cache", "dumps", "backups", "site-packages", "test-results", "playwright-report"]);
const TEXT_FILE = /\.(?:html?|xhtml|md|mdx|txt|rst|jsx?|mjs|cjs|tsx?|vue|svelte|astro|php|twig|blade|erb|ejs|hbs|liquid|njk|py|rb|go|rs|java|kt|swift|dart|cs|json|ya?ml|toml|xml|plist|strings|arb|po|css|scss)$/i;
const GENERATED_FILE = /(?:\.min\.[a-z]+|\.map|[.-]lock(?:\.[a-z]+)?)$|^(?:package-lock|npm-shrinkwrap)\.json$/i;
const FILE_MAX_BYTES = 512 * 1024;
const TOTAL_MAX_BYTES = 96 * 1024 * 1024;
const ENTRIES_MAX = 40_000;
const LINKS_MAX = 200;
const HOSTS_MAX = 20;
const BUDGET_MS = 6_000;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** @param {unknown} value */
export function linkHosts(value) {
  const hosts = [...new Set(String(value || "").toLowerCase().split(",").map((host) => host.trim()).filter(Boolean))];
  if (!hosts.length || hosts.length > HOSTS_MAX || hosts.some((host) => !HOST.test(host))) {
    throw Object.assign(new Error(`List 1 to ${HOSTS_MAX} host names, such as example.com.`), { statusCode: 400 });
  }
  return hosts;
}

/**
 * Links to `hosts` (or their subdomains) written in a text, with or without https://.
 * @param {string} text
 * @param {string[]} hosts
 */
export function linksInText(text, hosts) {
  const names = hosts.map((host) => host.replaceAll(".", "\\.")).join("|");
  const pattern = new RegExp(`(?<![\\w.@-])(?:https?:\\/\\/)?((?:[a-z0-9-]{1,63}\\.){0,3}(?:${names}))(\\/[\\w.@%~+/-]{1,200})`, "gi");
  // JSON and some templates write https:\/\/host\/path.
  return [...text.replaceAll("\\/", "/").matchAll(pattern)].map(([, host, pathname]) => `https://${host.toLowerCase()}${pathname.replace(/[./]+$/, "")}`);
}

/**
 * @param {string[]} roots
 * @param {string[]} hosts
 * @param {{ clock?: () => number, budgetMs?: number }} [options]
 */
export async function findProjectLinks(roots, hosts, { clock = () => Date.now(), budgetMs = BUDGET_MS } = {}) {
  const deadline = clock() + budgetMs;
  /** @type {Map<string, { url: string, files: Set<string> }>} */
  const found = new Map();
  const seen = new Set();
  let entries = 0;
  let bytes = 0;
  let truncated = false;
  // Breadth first: a README or a site footer is read before deep folders if the time budget runs out.
  const queue = (await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)))).flatMap((root) => (root ? [{ root, dir: root }] : []));
  while (queue.length && !truncated) {
    const { root, dir } = /** @type {{ root: string, dir: string }} */ (queue.shift());
    if (seen.has(dir)) continue;
    seen.add(dir);
    const items = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const item of items) {
      entries += 1;
      if (entries > ENTRIES_MAX || bytes > TOTAL_MAX_BYTES || clock() > deadline) { truncated = true; break; }
      // Hidden entries hold settings and secrets (.env, .git). Symbolic links are neither files nor folders here.
      if (item.name.startsWith(".")) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        if (!SKIPPED_DIRS.has(item.name.toLowerCase())) queue.push({ root, dir: full });
        continue;
      }
      if (!item.isFile() || !TEXT_FILE.test(item.name) || GENERATED_FILE.test(item.name)) continue;
      const stat = await fs.lstat(full).catch(() => null);
      if (!stat?.isFile() || stat.size > FILE_MAX_BYTES) continue;
      bytes += stat.size;
      const text = await readPlainFile(full);
      for (const url of linksInText(text, hosts)) {
        const key = url.toLowerCase();
        const link = found.get(key) || { url, files: new Set() };
        link.files.add(path.relative(root, full));
        found.set(key, link);
      }
    }
  }
  const links = [...found.values()]
    .map(({ url, files }) => ({ url, count: files.size, file: [...files][0] }))
    .sort((a, b) => b.count - a.count || a.url.localeCompare(b.url));
  return { links: links.slice(0, LINKS_MAX), truncated: truncated || links.length > LINKS_MAX };
}

// O_NOFOLLOW: an agent may swap the file for a link between the check and the read.
/** @param {string} file */
async function readPlainFile(file) {
  let handle;
  try {
    handle = await fs.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    return await handle.readFile("utf8");
  } catch {
    return "";
  } finally {
    await handle?.close();
  }
}
