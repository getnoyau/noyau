// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Reading things that may change while Noyau and the agents write: files, SQLite databases and Git repositories.
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { projectExecFile, projectSpawn } from "../project-exec.js";
import { redactSecrets } from "../tool-activity.js";
import { CHUNK_BYTES, backupError } from "./format.js";

const ATTEMPTS = 3;
const changedSince = (before, after) => before.size !== after.size || before.mtimeMs !== after.mtimeMs;

/**
 * Hands the content of a file to `store`, chunk by chunk, as one consistent version. A log that grew while being read
 * is cut at its last complete line; any other file is read again, then reported.
 * @param {string} file @param {(chunk: Buffer) => Promise<string>} store
 * @param {{ afterChunk?: () => any }} [hooks]
 */
export async function readStable(file, store, { afterChunk } = {}) {
  const appendOnly = file.endsWith(".jsonl");
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const handle = await fs.open(file, "r");
    try {
      const before = await handle.stat();
      const chunks = [];
      let offset = 0;
      let last = null;
      while (offset < before.size) {
        const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, before.size - offset));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
        if (!bytesRead) break;
        offset += bytesRead;
        if (last) chunks.push(await store(last));
        last = buffer.subarray(0, bytesRead);
        await afterChunk?.();
      }
      const moved = changedSince(before, await handle.stat()) || offset !== before.size;
      if (moved && !appendOnly) continue;
      if (moved && last) {
        const end = last.lastIndexOf(10) + 1;
        offset -= last.length - end;
        last = last.subarray(0, end);
      }
      if (last?.length) chunks.push(await store(last));
      return { chunks, size: offset, mtimeMs: before.mtimeMs };
    } finally {
      await handle.close();
    }
  }
  throw backupError("changing", "The file kept changing while it was read.");
}

export async function isSqlite(file) {
  if (!/\.(db|sqlite3?)$/i.test(file)) return false;
  const handle = await fs.open(file, "r");
  try {
    const head = Buffer.alloc(16);
    await handle.read(head, 0, 16, 0);
    return head.toString("latin1") === "SQLite format 3\0";
  } finally { await handle.close(); }
}

/** A compact, consistent copy of a database in use, made by SQLite itself. */
export async function copySqlite(file, target) {
  const { DatabaseSync } = await import("node:sqlite");
  await fs.rm(target, { force: true });
  const database = new DatabaseSync(file, { readOnly: true });
  try { database.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`); }
  finally { database.close(); }
}

const SECRET_FIELD = /(password|secret|token|apikey|api[_-]key|privatekey|hash|salt|cookie|authorization|credential|webhookurl)/i;
// "OPENAI_KEY" holds a secret, "project_key" does not: these names count only with a value shaped like one.
const MAYBE_SECRET_FIELD = /[_-](key|pat)$/i;
const SECRET_SHAPE = /^(?=.*\d)(?=.*[a-z])[^\s]{16,}$/i;
// Addresses whose path is the secret.
const HOOK_URL = /\b(https?:\/\/[^/\s"']+)\/[^\s"']*?(?:hooks?\/|services\/T|bot\d+:)[^\s"']*/gi;
// Whatever their names, what these hold is how a program signs in.
const SECRET_HOLDER = /^(env|headers)$/i;
const SECRET_FLAG = /^(-H|--?[\w-]*(token|key|secret|password|pat|auth|header|cookie)[\w-]*)$/i;
const SECRET_PARAMETER = /([?&](?:[\w-]*(?:token|key|secret|password|auth|sig)[\w-]*)=)[^&#\s"']+/gi;

// A text with spaces is something a person wrote, a note or a task: it is kept as written. Settings are single words.
const scrubString = (text) => (/\s/.test(text) ? text : redactSecrets(text)
  .replace(HOOK_URL, "$1/removed")
  .replace(/\b(https?:\/\/)[^/\s"'@]+@/gi, "$1")
  .replace(SECRET_PARAMETER, "$1removed"));

/** Command line arguments: the value after (or inside) an option that names a secret goes. */
const scrubArgs = (args) => args.filter((item, index) => !SECRET_FLAG.test(String(args[index - 1])))
  .map((item) => (typeof item === "string" && SECRET_FLAG.test(item.split("=")[0]) && item.includes("=") ? `${item.split("=")[0]}=removed` : item));

/** For an unencrypted backup: the same JSON without what is stored under a secret-looking name or looks like a secret. */
export function scrubJson(value, depth = 0) {
  if (depth > 60) return null;
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) return value.map((item) => scrubJson(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    // Counters such as "tokens": 1200 are numbers; an object under a secret name is dropped whole.
    if (SECRET_FIELD.test(key) && item !== null && !["number", "boolean"].includes(typeof item)) continue;
    if (MAYBE_SECRET_FIELD.test(key) && typeof item === "string" && SECRET_SHAPE.test(item)) continue;
    if (SECRET_HOLDER.test(key) && item && typeof item === "object") continue;
    out[key] = scrubJson(/^args$/i.test(key) && Array.isArray(item) ? scrubArgs(item) : item, depth + 1);
  }
  return out;
}

export function scrubText(text, file) {
  if (file.endsWith(".jsonl")) {
    return text.split("\n").filter(Boolean).map((line) => { try { return JSON.stringify(scrubJson(JSON.parse(line))); } catch { return ""; } }).filter(Boolean).join("\n") + "\n";
  }
  return `${JSON.stringify(scrubJson(JSON.parse(text)), null, 2)}\n`;
}

const SAFE_GIT = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "gc.auto=0"];

/** git in a project folder: hooks and fsmonitor off, and as the agent user or sandboxed when project commands are. */
export async function git(cwd, args, { env = {} } = {}) {
  const { stdout } = await projectExecFile("git", [...SAFE_GIT, ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60_000 });
  return String(stdout);
}

const quiet = (promise) => promise.then((text) => text.trim(), () => "");
const lines = (text) => text.split("\n").filter(Boolean);
// An SSH user name is part of the address; a password, or anything before the @ of a web address (often a token), is not.
export const withoutUserInfo = (url) => String(url)
  .replace(/^(ssh:\/\/[^/@:]*):[^/@]*@/i, "$1@")
  .replace(/^((?!ssh:)[a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");

export const isRepository = async (root) => Boolean(await fs.lstat(path.join(root, ".git")).catch(() => null));

/** Git pathspec of the .env files of a repository, dependencies left out. */
export const ENV_PATHS = [":(glob)**/.env*", ":(exclude,glob)**/node_modules/**"];

/** The .env files Git ignores, relative to the repository. It never notices them changing. */
export async function ignoredEnvFiles(root) {
  return (await git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ...ENV_PATHS])).split("\0").filter(Boolean);
}

async function bundleTo(cwd, args, target) {
  const child = projectSpawn("git", [...SAFE_GIT, "bundle", "create", "-", ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr?.on("data", (data) => { errors = `${errors}${data}`.slice(-2000); });
  const done = new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  const [, code] = await Promise.all([pipeline(child.stdout, createWriteStream(target, { mode: 0o600 })), done]);
  if (code !== 0) throw new Error(errors.trim() || `git bundle ended with ${code}`);
}

/**
 * What only this machine has of a repository: local commits, stashes and, per worktree, the uncommitted files as a
 * commit built in a separate index. Branches, index and stash of the person are not touched.
 * @param {string} root @param {string} bundleFile @param {{ limit?: number, secret?: (relative: string) => boolean }} [options]
 * Files `secret` names stay out of the uncommitted commit: what is in Git's history or a stash is carried as Git has it.
 */
/** @type {Map<string, Promise<any>>} */
const capturing = new Map();

/**
 * One capture of a repository at a time: it uses temporary refs and an index of its own inside the repository, which a
 * second copy running at the same moment would delete under it.
 */
/** @param {string} root @param {string} bundleFile @param {{ limit?: number, secret?: (file: string) => boolean }} [options] */
export function captureRepository(root, bundleFile, options = {}) {
  const run = () => capture(root, bundleFile, options);
  const done = (capturing.get(root) || Promise.resolve()).then(run, run);
  capturing.set(root, done);
  done.finally(() => { if (capturing.get(root) === done) capturing.delete(root); }).catch(() => {});
  return done;
}

/** @param {string} root @param {string} bundleFile @param {{ limit?: number, secret?: (file: string) => boolean }} options */
async function capture(root, bundleFile, { limit = Infinity, secret } = {}) {
  const temporaryRefs = [];
  const excluded = [];
  const keep = async (name, sha) => { const ref = `refs/noyau/backup/${name}`; await git(root, ["update-ref", ref, sha]); temporaryRefs.push(ref); return ref; };
  try {
    const worktrees = [];
    const listed = (await git(root, ["worktree", "list", "--porcelain"])).split("\n\n").filter(Boolean);
    for (const [index, block] of listed.entries()) {
      const at = /^worktree (.*)$/m.exec(block)?.[1];
      if (!at || !(await fs.stat(at).catch(() => null))) continue;
      const head = await quiet(git(at, ["rev-parse", "--verify", "-q", "HEAD"]));
      const branch = /^branch refs\/heads\/(.*)$/m.exec(block)?.[1] || null;
      let wip = null;
      if ((await git(at, ["status", "--porcelain", "--untracked-files=all"])).trim()) {
        const skip = [];
        if (secret) {
          // Untracked files and changed ones alike: a changed one keeps its committed version.
          const changed = `${await git(at, ["ls-files", "--others", "--exclude-standard", "-z"])}${head ? await git(at, ["diff", "--name-only", "--no-renames", "-z", "HEAD"]) : await git(at, ["ls-files", "-z"])}`;
          for (const file of new Set(changed.split("\0").filter(Boolean))) {
            if (!secret(file)) continue;
            skip.push(`:(exclude,literal)${file}`);
            excluded.push({ p: path.join(at, file), size: 0, reason: "needsEncryption" });
          }
        }
        if (Number.isFinite(limit)) {
          for (const file of (await git(at, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean)) {
            const stat = await fs.lstat(path.join(at, file)).catch(() => null);
            if (stat && stat.size > limit) { skip.push(`:(exclude,literal)${file}`); excluded.push({ p: path.join(at, file), size: stat.size, reason: "tooLarge" }); }
          }
        }
        const gitDir = (await git(at, ["rev-parse", "--absolute-git-dir"])).trim();
        const date = (head && await quiet(git(at, ["show", "-s", "--format=%cI", head]))) || "2000-01-01T00:00:00Z";
        const env = { GIT_INDEX_FILE: path.join(gitDir, "noyau-backup-index"), GIT_AUTHOR_NAME: "Noyau backup", GIT_AUTHOR_EMAIL: "backup@noyau.invalid", GIT_COMMITTER_NAME: "Noyau backup", GIT_COMMITTER_EMAIL: "backup@noyau.invalid", GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
        await git(at, head ? ["read-tree", head] : ["read-tree", "--empty"], { env });
        await git(at, ["add", "-A", "--", ".", ...skip], { env });
        const tree = (await git(at, ["write-tree"], { env })).trim();
        wip = (await git(at, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Uncommitted changes"], { env })).trim();
        await fs.rm(env.GIT_INDEX_FILE, { force: true }).catch(() => {});
        await keep(`wip-${index}`, wip);
      }
      if (head && !branch) await keep(`head-${index}`, head);
      worktrees.push({ path: at, main: index === 0, branch, head: head || null, wip });
    }
    const stashes = lines(await quiet(git(root, ["stash", "list", "--format=%H"])));
    for (const [index, sha] of stashes.entries()) await keep(`stash-${index}`, sha);
    const refs = Object.fromEntries(lines(await git(root, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/tags"])).map((line) => line.split(" ")));
    const remotes = {};
    for (const name of lines(await git(root, ["remote"]))) remotes[name] = withoutUserInfo((await git(root, ["remote", "get-url", name])).trim());
    const wanted = ["--branches", "--tags", "--glob=refs/noyau/backup/*"];
    const local = (Object.keys(refs).length || temporaryRefs.length) ? Number(await quiet(git(root, ["rev-list", "--count", ...wanted, "--not", "--remotes"]))) : 0;
    if (local > 0) await bundleTo(root, [...wanted, "--not", "--remotes"], bundleFile);
    const env = await ignoredEnvFiles(root);
    return {
      meta: { root, head: worktrees[0]?.branch || null, refs, remotes, worktrees, stashes },
      bundle: local > 0 ? bundleFile : null,
      envFiles: env,
      excluded,
    };
  } finally {
    for (const ref of temporaryRefs) await git(root, ["update-ref", "-d", ref]).catch(() => {});
  }
}
