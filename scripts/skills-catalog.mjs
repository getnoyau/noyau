#!/usr/bin/env node
// Certified skills catalogue (docs/skills-catalogue.md).
//   node scripts/skills-catalog.mjs build            pins, hashes, license-checks and reviews catalog/skills/sources.json into index.json
//   node scripts/skills-catalog.mjs sign [--key k]   signs index.json with the release key (namespace noyau-skills) into index.json.sig
//   node scripts/skills-catalog.mjs check [--remote] verifies the signature and the bundled files (--remote: GitHub files too)
// Building reads GitHub at each pinned commit; it never follows a branch.
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ACCEPTED_LICENSES, INDEX_FORMAT, INDEX_NAMESPACE, contentHash, isScript, reviewFile, sha256, verifyIndex } from "../apps/server/skills-certification.js";
import { parseFrontmatter } from "../packages/shared/skill-frontmatter.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CATALOG_DIR = path.join(ROOT, "catalog", "skills");
const DEFAULT_KEY = process.env.NOYAU_RELEASE_KEY || path.join(os.homedir(), ".ssh", "noyau_release_signing");
const LICENSE_TEXT = {
  "Apache-2.0": (text) => /Apache License/i.test(text) && /Version 2\.0/i.test(text),
  MIT: (text) => /Permission is hereby granted, free of charge/i.test(text),
};

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

/** True when the license file's text is the license the source claims. */
export function licenseMatches(spdx, text) {
  return ACCEPTED_LICENSES.includes(spdx) && Boolean(LICENSE_TEXT[spdx]?.(String(text)));
}

// Files of a source folder: [{ path (inside the skill), from (in the source repo) }].
async function localFiles(source) {
  const base = path.join(CATALOG_DIR, source.path);
  const out = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push({ path: path.relative(base, full).split(path.sep).join("/"), from: path.relative(CATALOG_DIR, full).split(path.sep).join("/") });
    }
  };
  await walk(base);
  return out;
}

async function github(url, fetchImpl) {
  const headers = { "User-Agent": "noyau-skills-catalog" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetchImpl(url, { headers });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

function makeReader(fetchImpl) {
  const trees = new Map();
  return {
    async list(source) {
      if (source.repo === "local") return localFiles(source);
      const key = `${source.repo}@${source.commit}`;
      if (!trees.has(key)) trees.set(key, (await github(`https://api.github.com/repos/${source.repo}/git/trees/${source.commit}?recursive=1`, fetchImpl)).json());
      const tree = await trees.get(key);
      if (tree.truncated) throw new Error(`${key}: file list truncated`);
      const prefix = `${source.path}/`;
      return tree.tree.filter((item) => item.type === "blob" && item.path.startsWith(prefix)).map((item) => ({ path: item.path.slice(prefix.length), from: item.path }));
    },
    async read(source, from) {
      if (source.repo === "local") return fs.readFile(path.join(CATALOG_DIR, from));
      const response = await github(`https://raw.githubusercontent.com/${source.repo}/${source.commit}/${from}`, fetchImpl);
      return Buffer.from(await response.arrayBuffer());
    },
  };
}

// What each engine does with the skill; gaps come from the frontmatter and the scripts it ships.
function engineSupport(frontmatter, scripts) {
  const needs = scripts.length ? `runs ${scripts.length} bundled script${scripts.length > 1 ? "s" : ""} through the engine's shell` : "";
  const claude = ["full (.claude/skills)", needs].filter(Boolean).join("; ");
  const other = (folder) => ["full (" + folder + ")", frontmatter["allowed-tools"] ? "allowed-tools is ignored" : "", needs].filter(Boolean).join("; ");
  return { claude, codex: other(".agents/skills"), antigravity: other(".agents/skills") };
}

/** One index entry from a source item; throws when it is not pinned, not licensed as claimed, or blocked by the review. */
export async function buildEntry(item, reader, { localCommit }) {
  const source = { ...item.source };
  if (source.repo === "local") source.commit = localCommit(source);
  if (!/^[0-9a-f]{40}$/.test(String(source.commit || ""))) throw new Error(`${item.id}: not pinned to a commit`);
  const listed = (await reader.list(source)).filter((file) => !/(^|\/)LICEN[CS]E(\.txt|\.md)?$/i.test(file.path) || file.from === source.license.file);
  const licenseName = path.posix.basename(source.license.file);
  if (!listed.some((file) => file.from === source.license.file)) listed.push({ path: licenseName, from: source.license.file });
  const files = [];
  const scripts = [];
  let frontmatter = {};
  for (const file of listed.sort((a, b) => a.path.localeCompare(b.path))) {
    const data = await reader.read(source, file.from);
    if (file.from === source.license.file && !licenseMatches(source.license.spdx, data.toString("utf8"))) throw new Error(`${item.id}: ${file.from} is not the ${source.license.spdx} license`);
    const findings = reviewFile(file.path, data);
    const blocked = findings.filter((finding) => finding.level === "block");
    if (blocked.length) throw new Error(`${item.id}: ${file.path} blocked by the review (${blocked.map((finding) => `${finding.rule} line ${finding.line}`).join(", ")})`);
    if (isScript(file.path, data.toString("utf8"))) scripts.push({ path: file.path, notes: findings.map((finding) => `${finding.rule} (line ${finding.line})`) });
    if (file.path === "SKILL.md") frontmatter = parseFrontmatter(data.toString("utf8"));
    files.push({ path: file.path, from: file.from, sha256: sha256(data), bytes: data.length });
  }
  if (!files.some((file) => file.path === "SKILL.md")) throw new Error(`${item.id}: no SKILL.md`);
  if (frontmatter.name && frontmatter.name !== item.id) throw new Error(`${item.id}: SKILL.md names itself ${frontmatter.name}`);
  const url = source.repo === "local" ? "" : `https://github.com/${source.repo}/tree/${source.commit}/${source.path}`;
  return {
    title: item.title, description: item.description, kinds: item.kinds, license: source.license.spdx,
    source: { repo: source.repo, commit: source.commit, path: source.path, url },
    files, contentHash: contentHash(files),
    review: { verdict: "passed", scripts },
    engines: engineSupport(frontmatter, scripts),
  };
}

// Our own skills are pinned to the last commit that touched them: they must be committed first.
function localCommitOf(source) {
  const paths = [path.posix.join("catalog/skills", source.path), path.posix.join("catalog/skills", source.license.file)];
  if (git("status", "--porcelain", "--", ...paths)) throw new Error(`${source.path}: commit its changes before building the index`);
  return git("log", "-1", "--format=%H", "--", ...paths);
}

export async function buildIndex({ sources, fetchImpl = globalThis.fetch, localCommit = localCommitOf, now = () => new Date() }) {
  const reader = makeReader(fetchImpl);
  const skills = {};
  for (const item of sources.skills) skills[item.id] = await buildEntry(item, reader, { localCommit });
  for (const [kind, pack] of Object.entries(sources.packs || {})) {
    const unknown = pack.skills.filter((id) => !skills[id]);
    if (unknown.length) throw new Error(`pack ${kind}: unknown skills ${unknown.join(", ")}`);
  }
  return { format: INDEX_FORMAT, generatedAt: now().toISOString(), skills, packs: sources.packs || {} };
}

async function sign(key) {
  const file = path.join(CATALOG_DIR, "index.json");
  await fs.access(key).catch(() => { throw new Error(`Signing key not found: ${key}`); });
  await fs.rm(`${file}.sig`, { force: true });
  execFileSync("ssh-keygen", ["-Y", "sign", "-q", "-f", key, "-n", INDEX_NAMESPACE, file], { stdio: ["ignore", "pipe", "pipe"] });
}

async function check({ remote }) {
  const bytes = await fs.readFile(path.join(CATALOG_DIR, "index.json"));
  const index = await verifyIndex(bytes, await fs.readFile(path.join(CATALOG_DIR, "index.json.sig"), "utf8"));
  const reader = makeReader(globalThis.fetch);
  let checked = 0;
  for (const entry of Object.values(index.skills)) {
    if (entry.source.repo !== "local" && !remote) continue;
    for (const file of entry.files) {
      const data = await reader.read(entry.source, file.from);
      if (sha256(data) !== file.sha256) throw new Error(`${entry.id}: ${file.path} changed since the index was signed`);
      checked += 1;
    }
  }
  return { skills: Object.keys(index.skills).length, checked };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { key: { type: "string" }, remote: { type: "boolean" } } });
  const command = positionals[0];
  if (command === "build") {
    const sources = JSON.parse(await fs.readFile(path.join(CATALOG_DIR, "sources.json"), "utf8"));
    const index = await buildIndex({ sources });
    await fs.writeFile(path.join(CATALOG_DIR, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
    console.log(`index.json: ${Object.keys(index.skills).length} skills. Sign it next: node scripts/skills-catalog.mjs sign`);
  } else if (command === "sign") {
    await sign(values.key || DEFAULT_KEY);
    console.log("index.json.sig written.");
  } else if (command === "check") {
    const result = await check({ remote: Boolean(values.remote) });
    console.log(`Signature valid: ${result.skills} skills, ${result.checked} files match.`);
  } else {
    console.log("Usage: node scripts/skills-catalog.mjs build | sign [--key <file>] | check [--remote]");
    process.exitCode = command ? 2 : 0;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
