#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Public-repository hygiene guard: blocks secrets, forbidden files, hardcoded personal home paths,
// and (when a local-only blocklist exists at ~/.config/noyau/leak-blocklist.json) private names/hosts.
// Usage:
//   node scripts/check-public-hygiene.mjs [--staged] [--strict] [--blocklist <path>]
//   node scripts/check-public-hygiene.mjs --commit-msg <file> [--blocklist <path>]
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainScript } from "./main-script.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_BLOCKLIST = path.join(os.homedir(), ".config", "noyau", "leak-blocklist.json");

export const FORBIDDEN_FILES = [
  /(^|\/)\.env(\.(?!example$)|$)/,
  /\.(p8|pem|key|p12|jks|keystore|mobileprovision|cer|crt|sqlite|db)$/i,
  /(^|\/)\.data\//,
  /(^|\/)(google-services\.json|GoogleService-Info\.plist)$/,
  /(^|\/)(dumps|backups)\//,
];

export const SECRET_PATTERNS = [
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/, "sk- API key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, "GitHub fine-grained token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key material"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "Google API key"],
  [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/, "Telegram bot token"],
  [/\bntn_[A-Za-z0-9]{30,}|\bsecret_[A-Za-z0-9]{40,}/, "Notion token"],
];

// Generic placeholder usernames allowed in docs, examples and tests.
const ALLOWED_HOME_USERS = new Set([
  "admin", "agent", "alex", "alexandra", "alice", "app", "bar", "bob", "builder", "camille", "ci", "demo", "dev", "example",
  "foo", "home", "jane", "john", "lea", "linuxbrew", "me", "name", "node", "noyau", "operator", "owner",
  "project", "root", "runner", "someone", "test", "ubuntu", "user", "username", "you", "your-user",
  "yourname", "noyau-agent", "noyau-agents",
]);

const HOME_PATH = /(?:^|[^A-Za-z0-9_])\/(?:home|Users)\/([a-zA-Z][a-zA-Z0-9._-]{1,31})(?:\/|(?=["'`\s,;):]|$))/g;
const BINARY_SAMPLE_BYTES = 8192;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** Loads an optional local-only blocklist JSON ({ terms: string[], allowPaths?: string[] }). */
export async function loadLocalBlocklist(filePath = process.env.NOYAU_LEAK_BLOCKLIST || DEFAULT_BLOCKLIST) {
  if (!filePath) return { terms: [], allowPaths: [] };
  try {
    const raw = JSON.parse(await fs.readFile(filePath, "utf8"));
    const terms = Array.isArray(raw?.terms) ? raw.terms.map((item) => String(item).trim()).filter((item) => item.length >= 3) : [];
    const allowPaths = Array.isArray(raw?.allowPaths) ? raw.allowPaths.map((item) => String(item)) : [];
    return { terms, allowPaths };
  } catch {
    return { terms: [], allowPaths: [] };
  }
}

function buildBlocklistRegex(terms) {
  if (!terms.length) return null;
  return new RegExp(`(?<![a-z0-9])(?:${terms.map(escapeRegex).join("|")})(?![a-z0-9])`, "i");
}

function shouldSkipPath(file, skipPrefixes) {
  return skipPrefixes.some((prefix) => file === prefix || file.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
}

/** Scans a single text string (file content or commit message) for leaks. */
export function scanText(text, { file = "<text>", blocklistRegex = null, checkHomePaths = true } = {}) {
  const problems = [];
  for (const [pattern, label] of SECRET_PATTERNS) {
    const match = pattern.exec(text);
    if (match) problems.push({ file, line: lineOf(text, match.index), issue: label });
  }
  if (checkHomePaths) {
    for (const match of text.matchAll(HOME_PATH)) {
      const user = match[1].toLowerCase();
      if (!ALLOWED_HOME_USERS.has(user)) {
        problems.push({ file, line: lineOf(text, match.index), issue: "hardcoded personal home path" });
        break;
      }
    }
  }
  if (blocklistRegex) {
    const match = blocklistRegex.exec(text);
    if (match) problems.push({ file, line: lineOf(text, match.index), issue: "matches local private blocklist" });
  }
  return problems;
}

const AI_NAMES = "claude|anthropic|codex|openai|chatgpt|gpt-|copilot|cursor|gemini|antigravity";
const ATTRIBUTION_LINE = new RegExp(`^\\s*co-authored-by:.*(?:${AI_NAMES})|^[^\\p{L}\\p{N}]*generated (?:with|by) .*(?:${AI_NAMES})`, "iu");

/** AI attribution in a commit message: whole lines only, so prose quoting these words passes. The diff of `git commit -v` is ignored. */
export function attributionProblems(message, file = "<message>") {
  const [body] = message.split(/^# -+ >8 -+$/m);
  return body.split("\n").flatMap((line, index) => ATTRIBUTION_LINE.test(line) ? [{ file, line: index + 1, issue: "AI attribution line, remove it" }] : []);
}

/** Checks a list of repository-relative files on disk (or via a custom reader for staged index content). */
export async function checkFiles({ root = REPO_ROOT, files, readFile = null, blocklist = { terms: [], allowPaths: [] }, skipPrefixes = [] }) {
  const problems = [];
  const blocklistRegex = buildBlocklistRegex(blocklist.terms || []);
  const allowPaths = new Set(blocklist.allowPaths || []);
  for (const file of files) {
    if (!file || shouldSkipPath(file, skipPrefixes)) continue;
    if (FORBIDDEN_FILES.some((pattern) => pattern.test(file))) {
      problems.push({ file, issue: "forbidden file" });
      continue;
    }
    if (blocklistRegex && !allowPaths.has(file) && blocklistRegex.test(file)) {
      problems.push({ file, issue: "path matches local private blocklist" });
    }
    let buffer;
    try {
      buffer = readFile ? await readFile(file) : await fs.readFile(path.join(root, file));
    } catch {
      continue;
    }
    if (!buffer || !buffer.length) continue;
    const binary = buffer.subarray(0, BINARY_SAMPLE_BYTES).includes(0);
    const text = binary ? (buffer.toString("latin1").match(/[\x20-\x7e]{6,}/g) || []).join("\n") : buffer.toString("utf8");
    const isTestSelf = file === "test/public-hygiene.test.js" || file === "scripts/check-public-hygiene.mjs";
    problems.push(...scanText(text, {
      file,
      blocklistRegex: binary || allowPaths.has(file) || isTestSelf ? null : blocklistRegex,
      checkHomePaths: !binary && !isTestSelf && !/(^|\/)package-lock\.json$/.test(file),
    }));
  }
  return { checked: files.length, problems };
}

function gitLines(root, argv) {
  return execFileSync("git", argv, { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
}

async function privateSkipPrefixes(root, strict) {
  if (strict) return [];
  const publishScript = path.join(root, "scripts", "publish-public.mjs");
  try {
    await fs.access(publishScript);
    const mod = await import(`file://${publishScript}`);
    return (mod.EXCLUDES || []).map((entry) => entry.path);
  } catch {
    return [];
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  const strict = argv.includes("--strict");
  const staged = argv.includes("--staged");
  const commitMsgFile = opt("--commit-msg");
  const blocklist = await loadLocalBlocklist(opt("--blocklist") || undefined);

  if (commitMsgFile) {
    const message = await fs.readFile(commitMsgFile, "utf8");
    const problems = [...scanText(message, { file: commitMsgFile, blocklistRegex: buildBlocklistRegex(blocklist.terms) }), ...attributionProblems(message, commitMsgFile)];
    if (problems.length) {
      for (const p of problems) console.error(`BLOCKED commit message (line ${p.line}): ${p.issue}`);
      process.exit(1);
    }
    return;
  }

  const skipPrefixes = await privateSkipPrefixes(REPO_ROOT, strict);
  const files = staged
    ? gitLines(REPO_ROOT, ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"])
    : gitLines(REPO_ROOT, ["ls-files", "-z"]);
  const readFile = staged
    ? (file) => execFileSync("git", ["show", `:${file}`], { cwd: REPO_ROOT, maxBuffer: 1 << 26 })
    : null;

  const { checked, problems } = await checkFiles({ root: REPO_ROOT, files, readFile, blocklist, skipPrefixes });
  if (problems.length) {
    for (const p of problems) console.error(`BLOCKED ${p.file}${p.line ? `:${p.line}` : ""}: ${p.issue}`);
    console.error(`${problems.length} hygiene problem(s) found across ${checked} file(s).`);
    process.exit(1);
  }
  console.log(`Public hygiene check OK (${checked} files checked).`);
}

if (isMainScript(import.meta.url)) main();
