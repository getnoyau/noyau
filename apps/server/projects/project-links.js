// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Finds links to given sites in a project's folder (plugins: ctx.noyau.projects.links). Only the links leave this
// module, never the text around them: no query string, no fragment, no credentials.
import { projectWalk, readPlainFile } from "./project-walk.js";

const TEXT_FILE = /\.(?:html?|xhtml|md|mdx|txt|rst|jsx?|mjs|cjs|tsx?|vue|svelte|astro|php|twig|blade|erb|ejs|hbs|liquid|njk|py|rb|go|rs|java|kt|swift|dart|cs|json|ya?ml|toml|xml|plist|strings|arb|po|css|scss)$/i;
const GENERATED_FILE = /(?:\.min\.[a-z]+|\.map|[.-]lock(?:\.[a-z]+)?)$|^(?:package-lock|npm-shrinkwrap)\.json$/i;
// Tests and their samples hold invented profiles, not the project's own.
const TEST_FILE = /[._-](?:test|spec|e2e|stories)\.[a-z]+$/i;
const TEST_DIRS = new Set(["test", "tests", "__tests__", "__mocks__", "e2e", "fixtures", "__fixtures__", "mocks", "samples", "examples"]);
// Where a project shows its own profiles: named before the code that also holds the link.
const SHOWN = /^(?:readme[^/]*|docs\/.+)$|\.(?:x?html?|astro)$/i;
const FILE_MAX_BYTES = 512 * 1024;
const TOTAL_MAX_CHARS = 96 * 1024 * 1024;
const LINKS_MAX = 200;
const HOSTS_MAX = 20;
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
 * The links of the folder, after the profile addresses the project's own playbooks proved. A link found both ways is one entry.
 * @param {{ links: { url: string, count: number, file: string | null }[], truncated: boolean }} found
 * @param {string[]} addresses
 * @param {string[]} hosts
 */
export function withProvenProfiles({ links, truncated }, addresses, hosts) {
  const proven = new Map();
  for (const address of addresses) {
    const { hostname, pathname } = new URL(address);
    if (!hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))) continue;
    const url = `https://${hostname}${pathname.replace(/\/+$/, "")}`;
    const key = url.toLowerCase();
    const known = links.find((link) => link.url.toLowerCase() === key);
    proven.set(key, { url, count: known?.count || 0, file: known?.file || null, source: "playbook" });
  }
  const all = [...proven.values(), ...links.filter(({ url }) => !proven.has(url.toLowerCase()))];
  return { links: all.slice(0, LINKS_MAX), truncated: truncated || all.length > LINKS_MAX };
}

/**
 * @param {string[]} roots
 * @param {string[]} hosts
 * @param {{ clock?: () => number, budgetMs?: number }} [options]
 */
export async function findProjectLinks(roots, hosts, options) {
  const walk = projectWalk({ ...options, skipDir: (name) => TEST_DIRS.has(name) });
  /** @type {Map<string, { url: string, files: Set<string> }>} */
  const found = new Map();
  let chars = 0;
  for await (const { file, relative } of walk.files(roots, (name) => TEXT_FILE.test(name) && !GENERATED_FILE.test(name) && !TEST_FILE.test(name))) {
    const text = await readPlainFile(file, FILE_MAX_BYTES);
    chars += text.length;
    for (const url of linksInText(text, hosts)) {
      const key = url.toLowerCase();
      const link = found.get(key) || { url, files: new Set() };
      link.files.add(relative);
      found.set(key, link);
    }
    if (chars > TOTAL_MAX_CHARS) { walk.truncated = true; break; }
  }
  const links = [...found.values()]
    .map(({ url, files }) => ({ url, count: files.size, file: [...files].find((file) => SHOWN.test(file.replaceAll("\\", "/"))) || [...files][0] }))
    .sort((a, b) => b.count - a.count || a.url.localeCompare(b.url));
  return { links: links.slice(0, LINKS_MAX), truncated: walk.truncated || links.length > LINKS_MAX };
}
