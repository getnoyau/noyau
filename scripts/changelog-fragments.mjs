#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Changelog fragments (changelog.d/*.json) and what the merge queue makes of them: the version bump and the entry in
// apps/site/changelog.mjs. Pure functions, plus a small command:
//   node scripts/changelog-fragments.mjs new --kind patch|minor|major [--title "..."] ["What changes for users." ...]
//   node scripts/changelog-fragments.mjs check
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const FRAGMENT_DIR = "changelog.d";
export const KINDS = ["patch", "minor", "major"];
// Languages a released entry carries; between releases the newest entry is in English only.
export const RELEASE_LANGUAGES = ["en", "fr", "es", "de"];
export const DEFAULT_TITLE = "Latest improvements";
const INTERNAL_ITEM = "Internal maintenance: nothing changes in the app.";
const LIST_START = "export const CHANGELOG = [\n";

export const fragmentFile = (branch) => `${FRAGMENT_DIR}/${branch.replace(/[^A-Za-z0-9._-]+/g, "-")}.json`;
export const isFragmentPath = (file) => new RegExp(`^${FRAGMENT_DIR.replace(".", "\\.")}/[^/]+\\.json$`).test(file);

const isText = (value) => typeof value === "string" && value.trim().length > 0;

/** Validates a fragment's JSON text. Returns { kind, title, items }; throws with the reason. */
export function parseFragment(text, name = "fragment") {
  let raw;
  try { raw = JSON.parse(text); } catch (error) { throw new Error(`${name}: invalid JSON (${error.message})`); }
  const unknown = Object.keys(raw ?? {}).filter((key) => !["kind", "title", "en"].includes(key));
  if (unknown.length) throw new Error(`${name}: unknown field ${unknown.join(", ")} (only kind, title and en)`);
  if (!KINDS.includes(raw?.kind)) throw new Error(`${name}: kind must be ${KINDS.join(", ")}`);
  const items = typeof raw.en === "string" ? [raw.en] : raw.en;
  if (!Array.isArray(items) || !items.every(isText)) throw new Error(`${name}: en must be a sentence or a list of sentences`);
  if (!items.length && raw.kind !== "patch") throw new Error(`${name}: a ${raw.kind} change needs its sentence in en`);
  if (raw.title !== undefined && !isText(raw.title)) throw new Error(`${name}: title must be a text`);
  return { kind: raw.kind, title: raw.title?.trim() || null, items: items.map((item) => item.trim()) };
}

/** Fragments of a checkout, in name order: [{ name, kind, title, items }]. */
export function readFragments(root) {
  const directory = path.join(root, FRAGMENT_DIR);
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter((name) => name.endsWith(".json")).sort()
    .map((name) => ({ name, ...parseFragment(fs.readFileSync(path.join(directory, name), "utf8"), `${FRAGMENT_DIR}/${name}`) }));
}

export const highestKind = (kinds) => KINDS[Math.max(0, ...kinds.map((kind) => KINDS.indexOf(kind)))];

export function bumpVersion(version, kind) {
  const [major, minor, patch] = version.split(".").map(Number);
  if (kind === "major") return `${major + 1}.0.0`;
  return kind === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

/** The kind of change between two versions, null when the second is not above the first. */
export function kindBetween(from, to) {
  const [a, b] = [from, to].map((version) => version.split(".").map(Number));
  const index = a.findIndex((part, i) => part !== b[i]);
  return index < 0 || b[index] < a[index] ? null : ["major", "minor", "patch"][index];
}

/** The newest entry is still open (extended by each merge) as long as it was not translated for a release. */
export const isOpenEntry = (entry) => Boolean(entry) && !RELEASE_LANGUAGES.slice(1).some((lang) => entry[lang]);

/** The entry that ends at `version` once these fragments are merged: the open one extended, or a new one. */
export function nextEntry(changelog, fragments, { version, date }) {
  const latest = changelog[0];
  const open = isOpenEntry(latest) ? latest : null;
  const kept = open ? open.en.items.filter((item) => item !== INTERNAL_ITEM) : [];
  const items = [...new Set([...kept, ...fragments.flatMap((fragment) => fragment.items)])];
  const titled = [...fragments].sort((a, b) => KINDS.indexOf(b.kind) - KINDS.indexOf(a.kind)).find((fragment) => fragment.title);
  const title = (open && open.en.title !== DEFAULT_TITLE ? open.en.title : titled?.title) || DEFAULT_TITLE;
  return { from: open?.from || version, to: version, start: open?.start || date, end: date, en: { title, items: items.length ? items : [INTERNAL_ITEM] } };
}

/** apps/site/changelog.mjs with the entry on top; isReplacing: it takes the place of the open entry. */
export function writeEntry(source, entry, { isReplacing }) {
  const start = source.indexOf(LIST_START) + LIST_START.length;
  if (start < LIST_START.length) throw new Error("apps/site/changelog.mjs: the CHANGELOG list was not found");
  let end = start;
  if (isReplacing) {
    const close = "\n  },\n";
    end = source.indexOf(close, start) + close.length;
    if (end < close.length) throw new Error("apps/site/changelog.mjs: the newest entry has no end");
  }
  const text = JSON.stringify;
  const block = [
    "  {",
    `    from: ${text(entry.from)}, to: ${text(entry.to)}, start: ${text(entry.start)}, end: ${text(entry.end)},`,
    `    en: { title: ${text(entry.en.title)}, items: [`,
    ...entry.en.items.map((item) => `      ${text(item)},`),
    "    ] },",
    "  },",
    "",
  ].join("\n");
  return source.slice(0, start) + block + source.slice(end);
}

/** Sets the project's own version in package.json or package-lock.json, leaving every other byte alone. */
export function setVersion(text, version) {
  // The lock file repeats it under packages[""], right after the header.
  const count = /"lockfileVersion"/.test(text) ? 2 : 1;
  let done = 0;
  return text.replace(/^(\s*"version": ")[^"]+(")/gm, (match, before, after) => (done++ < count ? `${before}${version}${after}` : match));
}

/**
 * Notes of an old-style branch that bumped the version and the changelog itself, as a fragment; null when it did not.
 * Throws when it rewrote entries that were already there: that is a release, not a branch for the queue.
 */
export function legacyFragment({ base, branch }) {
  const kind = kindBetween(base.version, branch.version);
  const texts = (changelog) => changelog.flatMap((entry) => RELEASE_LANGUAGES.flatMap((lang) => entry[lang]?.items || []));
  const after = new Set(texts(branch.changelog));
  if (texts(base.changelog).some((item) => !after.has(item))) throw new Error("rewrites changelog entries that are already on main: integrate it by hand");
  if (!kind) return null;
  const before = new Set(texts(base.changelog));
  const touched = branch.changelog.filter((entry) => entry.en.items.some((item) => !before.has(item)));
  const items = touched.flatMap((entry) => entry.en.items.filter((item) => !before.has(item)));
  return { kind: items.length ? kind : "patch", title: touched[0]?.en.title || null, items };
}

function main() {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { kind: { type: "string" }, title: { type: "string" } } });
  const [command, ...items] = positionals;
  if (command === "check") {
    for (const fragment of readFragments(root)) console.log(`${fragment.name}: ${fragment.kind}, ${fragment.items.length} item(s)`);
    return;
  }
  if (command !== "new") throw new Error('Usage: changelog-fragments.mjs new --kind patch|minor|major [--title "..."] ["What changes for users." ...] | check');
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: root, encoding: "utf8" }).trim();
  if (!branch || branch === "main") throw new Error("Create your branch first: the fragment is named after it.");
  const content = `${JSON.stringify({ kind: values.kind, ...(values.title ? { title: values.title } : {}), en: items }, null, 2)}\n`;
  const file = fragmentFile(branch);
  parseFragment(content, file);
  fs.mkdirSync(path.join(root, FRAGMENT_DIR), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
  console.log(file);
}

if (process.argv[1] && pathToFileURL(fs.realpathSync(process.argv[1])).href === pathToFileURL(fileURLToPath(import.meta.url)).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
