// SPDX-License-Identifier: AGPL-3.0-only
// Local git review: per-turn snapshots, diff sources, file viewer, drafted commit + push.
import { projectExecFile, projectExecIsolated } from "./project-exec.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { confineTop, parseNumstat, pinFor, splitPatch } from "./agent-changes.js";
import { openConfined, writeConfined } from "./safe-file.js";
import { stripUrlCredentials } from "../../packages/shared/remote-access.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const MAX_PATCH = 900_000;
const MAX_VIEW = 1_500_000;
const MAX_TURNS = 60;
const MAX_UNTRACKED_SNAPSHOT = 4000;
// Compiled apps embed keys (Google, Firebase) that would stay in the repository's objects: untracked ones are left out,
// even in a project whose .gitignore forgets them.
const BUILD_OUTPUT = ["**/android/**/build/**", "**/.gradle/**", "**/ios/**/build/**", "**/DerivedData/**"].map((pattern) => `:(exclude,glob)${pattern}`);

// Callers pass a toplevel from repoTop: it is pinned with --work-tree so a config edited after the check cannot move it.
export function git(cwd, args, { timeout = 20000, allowFail = false, env = null, run = execFileAsync, truncate = false, discover = false } = {}) {
  const pin = discover ? { args: [], env: null } : pinFor(cwd);
  // In a member's scope, git runs only on a toplevel whose git dirs were checked and pinned.
  if (pin.refused) return allowFail ? Promise.resolve(null) : Promise.reject(Object.assign(new Error("This folder's git repository points outside the agent's folder."), { statusCode: 403 }));
  const merged = env || pin.env ? { ...process.env, ...env, ...pin.env } : process.env;
  return run("git", ["-C", cwd, ...pin.args, ...args], { timeout, maxBuffer: 40 * 1024 * 1024, env: merged })
    .then(({ stdout }) => stdout)
    .catch((error) => {
      if (truncate && error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" && typeof error.stdout === "string") return error.stdout;
      if (allowFail) return null;
      const detail = String(error.stderr || error.message || "").trim().split("\n").slice(-3).join(" ");
      throw new Error(detail || "git command failed.");
    });
}

const safeId = (value) => String(value || "").replace(/[^\w.-]+/g, "_").slice(0, 80);
const turnPrefix = (sessionId) => `refs/noyau/turns/${safeId(sessionId)}/`;

export async function repoTop(cwd) {
  const top = (await git(cwd, ["rev-parse", "--show-toplevel"], { allowFail: true, discover: true }))?.trim() || null;
  return confineTop(cwd, top, (dir, args, options) => git(dir, args, { ...options, discover: true }));
}

async function headCommit(top) {
  return (await git(top, ["rev-parse", "--verify", "-q", "HEAD"], { allowFail: true }))?.trim() || null;
}

// Tree of the working folder as is (tracked + untracked outside .gitignore), without touching the real index.
export async function workingTree(top) {
  const index = (await git(top, ["rev-parse", "--git-path", "index"])).trim();
  const real = path.isAbsolute(index) ? index : path.join(top, index);
  // Next to the real index: a sandboxed git has its own /tmp. The agent user may not write there, so it keeps the shared /tmp.
  const temp = path.join(projectExecIsolated() ? os.tmpdir() : path.dirname(real), `noyau-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    // Copy of the index: git only rehashes modified files.
    // Original date kept: otherwise git considers files modified within the same second clean ("racy git").
    const copied = await fs.copyFile(real, temp).then(async () => { const stat = await fs.stat(real); await fs.utimes(temp, stat.atime, stat.mtime); return true; }, () => false);
    const env = { GIT_INDEX_FILE: temp };
    if (!copied) await git(top, (await headCommit(top)) ? ["read-tree", "HEAD"] : ["read-tree", "--empty"], { env });
    const untracked = (await git(top, ["ls-files", "--others", "--exclude-standard", "-z"], { truncate: true, allowFail: true })) || "";
    await git(top, ["add", "-u"], { env, timeout: 60000 });
    if (untracked.split("\0").filter(Boolean).length <= MAX_UNTRACKED_SNAPSHOT) await git(top, ["add", "-A", "--", ".", ...BUILD_OUTPUT], { env, timeout: 60000 });
    return (await git(top, ["write-tree"], { env })).trim();
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

// Snapshot when a turn starts: off-branch commit, kept by a refs/noyau/turns reference.
export async function snapshotTurn(cwd, sessionId, prompt = "") {
  const top = await repoTop(cwd);
  if (!top) return null;
  const tree = await workingTree(top);
  const head = await headCommit(top);
  const message = `noyau turn\n\n${String(prompt || "").replace(/\s+/g, " ").trim().slice(0, 240)}`;
  const commit = (await git(top, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", message], { env: { GIT_AUTHOR_NAME: "Noyau", GIT_AUTHOR_EMAIL: "noyau@localhost", GIT_COMMITTER_NAME: "Noyau", GIT_COMMITTER_EMAIL: "noyau@localhost" } })).trim();
  const stamp = String(Date.now()).padStart(14, "0");
  await git(top, ["update-ref", `${turnPrefix(sessionId)}${stamp}`, commit]);
  const turns = await listTurns(top, sessionId);
  for (const old of turns.slice(0, Math.max(0, turns.length - MAX_TURNS))) await git(top, ["update-ref", "-d", old.ref], { allowFail: true });
  return { id: stamp, commit, tree, head };
}

export async function listTurns(cwd, sessionId) {
  const top = await repoTop(cwd);
  if (!top) return [];
  const text = await git(top, ["for-each-ref", "--sort=refname", "--format=%(refname)%09%(objectname)%09%(subject)%09%(contents:body)", turnPrefix(sessionId)], { allowFail: true }) || "";
  return text.split("\n").filter(Boolean).map((line, index) => {
    const [ref, commit, , ...body] = line.split("\t");
    const id = ref.split("/").pop();
    return { index: index + 1, id, ref, commit, at: new Date(Number(id)).toISOString(), prompt: body.join("\t").trim() };
  });
}

// Files brought in by a pull/merge/rebase in the interval: to exclude from the turn diff,
// except those the agent touched itself or resolved a conflict on.
async function foreignFiles(top, fromHead, toHead, ownExtra) {
  if (!fromHead || !toHead || fromHead === toHead) return new Set();
  const merges = ((await git(top, ["rev-list", "--merges", "--first-parent", `${fromHead}..${toHead}`], { allowFail: true })) || "").split("\n").filter(Boolean);
  const rebased = (await git(top, ["merge-base", "--is-ancestor", fromHead, toHead], { allowFail: true })) === null;
  if (!merges.length && !rebased) return new Set();
  const own = new Set(ownExtra);
  // First parent only: commits from the other branch are not the agent's.
  const mine = (await git(top, ["log", "--no-merges", "--first-parent", "--format=", "--name-only", `${fromHead}..${toHead}`], { allowFail: true })) || "";
  const brought = new Set();
  if (rebased) {
    // Rewritten history: only the agent's commits count; the rest comes from the base.
    const base = (await git(top, ["merge-base", fromHead, toHead], { allowFail: true }))?.trim();
    const upstream = base ? (await git(top, ["diff", "--name-only", base, toHead], { allowFail: true })) || "" : "";
    const authored = (await git(top, ["log", "--no-merges", "--format=", "--name-only", `${base}..${fromHead}`], { allowFail: true })) || "";
    for (const file of upstream.split("\n").filter(Boolean)) brought.add(file);
    for (const file of authored.split("\n").filter(Boolean)) own.add(file);
  } else {
    for (const file of mine.split("\n").filter(Boolean)) own.add(file);
  }
  for (const merge of merges) {
    const incoming = (await git(top, ["diff", "--name-only", `${merge}^1`, merge], { allowFail: true })) || "";
    const resolved = (await git(top, ["diff-tree", "--cc", "--name-only", "--format=", merge], { allowFail: true })) || "";
    for (const file of resolved.split("\n").filter(Boolean)) own.add(file);
    for (const file of incoming.split("\n").filter(Boolean)) brought.add(file);
  }
  return new Set([...brought].filter((file) => !own.has(file)));
}

function classify(patch) {
  if (/^new file mode/m.test(patch)) return "added";
  if (/^deleted file mode/m.test(patch)) return "deleted";
  if (/^rename from/m.test(patch)) return "renamed";
  return "modified";
}

async function treeDiff(top, from, to, { whitespace = false, exclude = new Set() } = {}) {
  const flags = ["-M", "--no-color", "--no-ext-diff", ...(whitespace ? ["-w"] : [])];
  const target = to ? [from, to] : [from];
  const [numstat, patch] = await Promise.all([
    git(top, ["diff", ...target, "--numstat", ...flags], { truncate: true }),
    git(top, ["diff", ...target, ...flags], { truncate: true, timeout: 40000 }),
  ]);
  const patches = splitPatch(patch.length > MAX_PATCH ? patch.slice(0, MAX_PATCH) : patch);
  const files = parseNumstat(numstat).filter((file) => !exclude.has(file.path)).map((file) => {
    const text = patches.get(file.path) || "";
    const status = classify(text);
    const oldPath = status === "renamed" ? text.match(/^rename from (.+)$/m)?.[1] || null : null;
    return { ...file, status, oldPath, patch: text };
  });
  // With -w, a file that only changes in whitespace has no body left: remove it.
  return { files: whitespace ? files.filter((file) => file.patch.includes("@@") || file.status !== "modified") : files, truncated: patch.length > MAX_PATCH, excluded: [...exclude] };
}

async function baseOf(top, branch) {
  const configured = branch && (await git(top, ["config", "--get", `branch.${branch}.noyauBase`], { allowFail: true }))?.trim();
  if (configured) return configured;
  const remote = (await git(top, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { allowFail: true }))?.trim();
  const candidates = [remote?.replace(/^origin\//, ""), "main", "master", "dev"].filter(Boolean);
  for (const name of candidates) if (name !== branch && await git(top, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], { allowFail: true }) !== null) return name;
  return remote && remote !== `origin/${branch}` ? remote : null;
}

export async function repoState(cwd) {
  const top = await repoTop(cwd);
  if (!top) return { repo: false };
  const [branchText, upstreamText, statusText, head] = await Promise.all([
    git(top, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true }),
    git(top, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { allowFail: true }),
    git(top, ["status", "--porcelain"], { allowFail: true }),
    headCommit(top),
  ]);
  const branch = branchText?.trim() || "HEAD";
  const upstream = upstreamText?.trim() || null;
  const base = await baseOf(top, branch);
  const [ahead, behind, remote] = await Promise.all([
    upstream ? git(top, ["rev-list", "--count", `${upstream}..HEAD`], { allowFail: true }) : head ? git(top, ["rev-list", "--count", "HEAD", ...(base ? [`^${base}`] : [])], { allowFail: true }) : "0",
    upstream ? git(top, ["rev-list", "--count", `HEAD..${upstream}`], { allowFail: true }) : "0",
    git(top, ["remote", "get-url", "origin"], { allowFail: true }),
  ]);
  return {
    repo: true, top, branch, base, upstream, head,
    onBase: !base || branch === base,
    ahead: Number(ahead?.trim()) || 0, behind: Number(behind?.trim()) || 0,
    dirty: (statusText || "").split("\n").filter(Boolean).length,
    // Shown to session editors: a token embedded in the origin URL must never reach the client.
    remote: stripUrlCredentials(remote) || null,
  };
}

// A source = what the panel compares: turn, uncommitted, branch vs base, or a commit.
export async function diffSource(cwd, { source = "uncommitted", ref = null, sessionId = null, whitespace = false } = {}) {
  const state = await repoState(cwd);
  if (!state.repo) return { repo: false };
  const { top } = state;
  const empty = (await git(top, ["hash-object", "-t", "tree", "/dev/null"])).trim();
  if (source === "commit") {
    if (!/^[0-9a-f]{4,40}$/i.test(String(ref || ""))) throw new Error("Invalid commit.");
    const hash = (await git(top, ["rev-parse", "--verify", "-q", `${ref}^{commit}`], { allowFail: true }))?.trim();
    if (!hash) throw new Error("Commit not found.");
    const parent = (await git(top, ["rev-parse", "--verify", "-q", `${hash}^1`], { allowFail: true }))?.trim() || empty;
    const meta = (await git(top, ["show", "-s", "--format=%H%x09%h%x09%an%x09%cI%x09%s%x09%b", hash])).split("\t");
    return { ...state, source, ref: hash, commit: { hash: meta[0], short: meta[1], author: meta[2], date: meta[3], subject: meta[4], body: meta.slice(5).join("\t").trim() }, ...await treeDiff(top, parent, hash, { whitespace }) };
  }
  const now = await workingTree(top);
  if (source === "turn") {
    const turns = await listTurns(top, sessionId);
    if (!turns.length) return { ...state, source, turns: [], files: [], truncated: false, excluded: [] };
    // "all": accumulation of all the thread's turns, from the first snapshot to now.
    const all = ref === "all";
    const position = all ? 0 : ref ? turns.findIndex((turn) => turn.id === ref) : turns.length - 1;
    if (position < 0) throw new Error("Turn not found.");
    const start = turns[position];
    const next = all ? undefined : turns[position + 1];
    const fromHead = (await git(top, ["rev-parse", "--verify", "-q", `${start.commit}^1`], { allowFail: true }))?.trim() || null;
    const toHead = next ? (await git(top, ["rev-parse", "--verify", "-q", `${next.commit}^1`], { allowFail: true }))?.trim() || null : state.head;
    const toTree = next ? `${next.commit}^{tree}` : now;
    const pending = ((await git(top, ["diff", "--name-only", toHead || empty, toTree], { allowFail: true })) || "").split("\n").filter(Boolean);
    const exclude = await foreignFiles(top, fromHead, toHead, pending);
    let turnCommit = null;
    if (toHead && toHead !== fromHead) {
      const logLine = (await git(top, ["log", "-n", "1", "--format=%H%x09%h%x09%s", ...(fromHead ? [`${fromHead}..${toHead}`] : [toHead])], { allowFail: true }))?.trim();
      if (logLine) {
        const [hash, short, ...subject] = logLine.split("\t");
        turnCommit = { hash, short, subject: subject.join("\t") };
      }
    }
    return { ...state, source, ref: all ? "all" : start.id, turn: { ...start, last: !next, all }, turnCommit, turns: turns.map(({ ref: _ref, commit: _commit, ...turn }) => turn), ...await treeDiff(top, `${start.commit}^{tree}`, toTree, { whitespace, exclude }) };
  }
  if (source === "base") {
    if (!state.base || state.onBase) {
      const from = state.upstream ? (await git(top, ["merge-base", state.upstream, "HEAD"], { allowFail: true }))?.trim() : state.head;
      return { ...state, source, from: from || null, ...await treeDiff(top, from || empty, now, { whitespace }) };
    }
    const from = (await git(top, ["merge-base", state.base, "HEAD"], { allowFail: true }))?.trim() || empty;
    return { ...state, source, from, ...await treeDiff(top, from, now, { whitespace }) };
  }
  return { ...state, source: "uncommitted", ...await treeDiff(top, state.head || empty, now, { whitespace }) };
}

export async function listCommits(cwd, { limit = 100 } = {}) {
  const state = await repoState(cwd);
  if (!state.repo || !state.head) return { ...state, commits: [] };
  const text = await git(state.top, ["log", "-n", String(Math.min(limit, 100)), "--format=%H%x09%h%x09%an%x09%cI%x09%P%x09%s", "--shortstat", "HEAD"], { allowFail: true }) || "";
  const pushed = state.upstream ? new Set(((await git(state.top, ["rev-list", "-n", "400", state.upstream], { allowFail: true })) || "").split("\n").filter(Boolean)) : new Set();
  const commits = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (/^\s*\d+ files? changed/.test(line)) {
      const last = commits[commits.length - 1];
      if (last) { last.added = Number(line.match(/(\d+) insertion/)?.[1] || 0); last.removed = Number(line.match(/(\d+) deletion/)?.[1] || 0); }
      continue;
    }
    const [hash, short, author, date, parents, ...subject] = line.split("\t");
    commits.push({ hash, short, author, date, merge: parents.split(" ").length > 1, subject: subject.join("\t"), pushed: pushed.has(hash), added: 0, removed: 0 });
  }
  return { ...state, commits };
}

// Viewer: read confined to the repo, optionally at a given revision.
function insideRepo(top, file) {
  const clean = String(file || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.split("/").some((part) => part === "..")) throw Object.assign(new Error("Invalid path."), { statusCode: 400 });
  const full = path.resolve(top, clean);
  if (full !== top && !full.startsWith(`${top}${path.sep}`)) throw Object.assign(new Error("Path outside repository."), { statusCode: 400 });
  return { clean, full };
}

const LANGS = { js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", json: "json", md: "markdown", css: "css", scss: "css", html: "html", py: "python", rs: "rust", go: "go", sh: "shell", yml: "yaml", yaml: "yaml", toml: "toml", sql: "sql", java: "java", kt: "kotlin", swift: "swift", rb: "ruby", php: "php", c: "c", h: "c", cpp: "cpp", csv: "csv", tsv: "tsv", svg: "xml", xml: "xml" };
const languageOf = (file) => LANGS[String(file).split(".").pop().toLowerCase()] || "text";

export async function readWorkspaceFile(cwd, file, { ref = null } = {}) {
  const top = await repoTop(cwd) || path.resolve(cwd);
  const { clean, full } = insideRepo(top, file);
  let buffer;
  if (ref) {
    // No leading "-": git would read an option (--output=… would write a file).
    if (!/^[\w./^~][\w./^~-]{0,79}$/.test(ref)) throw new Error("Invalid revision.");
    const out = await git(top, ["show", `${ref}:${clean}`], { allowFail: true });
    if (out === null) throw Object.assign(new Error("File not present in this revision."), { statusCode: 404 });
    buffer = Buffer.from(out);
  } else {
    const opened = await openConfined(full, [top]);
    if (!opened) {
      const stat = await fs.lstat(full).catch(() => null);
      if (!stat) throw Object.assign(new Error("File not found."), { statusCode: 404 });
      if (stat.isDirectory()) throw Object.assign(new Error("This is not a file."), { statusCode: 400 });
      throw Object.assign(new Error("Path outside repository."), { statusCode: 400 });
    }
    try {
      if (opened.stat.size > MAX_VIEW) return { path: clean, size: opened.stat.size, tooLarge: true, language: languageOf(clean), readOnly: true };
      buffer = await opened.handle.readFile();
    } finally {
      await opened.handle.close().catch(() => {});
    }
  }
  const binary = buffer.subarray(0, 8000).includes(0);
  const content = binary ? "" : buffer.toString("utf8");
  return { path: clean, size: buffer.length, binary, content, language: languageOf(clean), ref: ref || null, readOnly: Boolean(ref) || binary, version: binary ? null : hashText(content) };
}

function hashText(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) { hash ^= text.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16);
}

// Save refused if the file changed since it was opened (the agent may be writing at the same time).
export async function writeWorkspaceFile(cwd, file, content, version) {
  const top = await repoTop(cwd) || path.resolve(cwd);
  const { full, clean } = insideRepo(top, file);
  if (typeof content !== "string" || content.length > MAX_VIEW) throw new Error("Invalid or oversized content.");
  // .git (config, hooks) makes git run commands; a link planted by the agent would write outside the repo.
  if (clean.split("/").some((part) => part.toLowerCase() === ".git")) throw Object.assign(new Error("The .git folder cannot be edited here."), { statusCode: 403 });
  const realTop = await fs.realpath(top);
  const realParent = await fs.realpath(path.dirname(full)).catch(() => null);
  const relParent = realParent ? path.relative(realTop, realParent) : "..";
  if (relParent.startsWith("..") || path.isAbsolute(relParent) || (await fs.lstat(full).catch(() => null))?.isSymbolicLink()) throw Object.assign(new Error("File outside repository."), { statusCode: 403 });
  const opened = await openConfined(full, [top]);
  const current = opened ? await opened.handle.readFile("utf8").finally(() => opened.handle.close().catch(() => {})) : null;
  if (current !== null && version && hashText(current) !== version) throw Object.assign(new Error("The file changed since it was opened: reload it before saving."), { conflict: true });
  if (!(await writeConfined(full, [top], Buffer.from(content)))) throw Object.assign(new Error("File outside repository."), { statusCode: 403 });
  return { path: clean, version: hashText(content), size: Buffer.byteLength(content) };
}

export async function listWorkspaceFiles(cwd, { limit = 20000 } = {}) {
  const top = await repoTop(cwd);
  if (!top) return { files: [] };
  const text = await git(top, ["ls-files", "-co", "--exclude-standard"], { truncate: true }) || "";
  const files = [...new Set(text.split("\n").filter(Boolean))];
  return { files: files.slice(0, limit), truncated: files.length > limit };
}

// Commit message: repo conventions (prefixes like "feat:") picked from the history.
export function conventionOf(subjects) {
  const list = subjects.filter(Boolean);
  const conventional = list.filter((subject) => /^(feat|fix|chore|docs|style|refactor|perf|test|build|ci)(\([^)]+\))?!?: /.test(subject)).length;
  const scoped = list.filter((subject) => /^\w+\([^)]+\): /.test(subject)).length;
  const lower = list.filter((subject) => /^[a-z]/.test(subject.replace(/^\w+(\([^)]+\))?!?: /, ""))).length;
  return { conventional: list.length > 0 && conventional / list.length >= 0.5, scoped: scoped > list.length / 3, lowercase: lower >= list.length / 2 };
}

function scopeOf(paths) {
  const dirs = paths.map((file) => {
    const parts = file.split("/");
    if (parts.length === 1) return null;
    const base = parts[parts.length - 1].replace(/\.(test|spec)?\.?[^.]+$/, "").replace(/\.\w+$/, "");
    return ["src", "server", "lib", "app", "apps", "packages"].includes(parts[0]) ? base.split(/[-_.]/)[0] : parts[0];
  }).filter(Boolean);
  const counts = new Map();
  for (const dir of dirs) counts.set(dir, (counts.get(dir) || 0) + 1);
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= dirs.length / 2 ? best[0] : null;
}

export function heuristicMessage(files, convention) {
  const paths = files.map((file) => file.path);
  const onlyDocs = paths.length && paths.every((file) => /\.(md|txt|rst)$/i.test(file) || file.startsWith("docs/"));
  const onlyTests = paths.length && paths.every((file) => /(\.test\.|\.spec\.|(^|\/)(e2e|test|tests)\/)/.test(file));
  const added = files.filter((file) => file.status === "added" || file.status === "untracked").length;
  const kind = onlyDocs ? "docs" : onlyTests ? "test" : added > files.length / 2 ? "feat" : "fix";
  const names = paths.map((file) => file.split("/").pop());
  const what = names.length <= 3 ? names.join(", ") : `${names.slice(0, 2).join(", ")} et ${names.length - 2} autres`;
  const verb = onlyDocs ? "update" : added === files.length ? "add" : "update";
  const scope = convention.scoped ? scopeOf(paths) : null;
  const subject = convention.conventional ? `${kind}${scope ? `(${scope})` : ""}: ${verb} ${what}` : `${verb[0].toUpperCase()}${verb.slice(1)} ${what}`;
  return subject.slice(0, 72);
}

// Draft: the local AI summarizes the diff when available, otherwise heuristic, always editable.
export async function draftCommit(cwd, { llm = null, timeoutMs = 25000 } = {}) {
  const diff = await diffSource(cwd, { source: "uncommitted" });
  if (!diff.repo) throw new Error("This folder is not a git repository.");
  const subjects = ((await git(diff.top, ["log", "-n", "30", "--no-merges", "--format=%s"], { allowFail: true })) || "").split("\n");
  const convention = conventionOf(subjects);
  const files = diff.files;
  if (!files.length) return { subject: "", body: "", files: 0, source: "none", convention };
  const fallback = heuristicMessage(files, convention);
  const bullets = files.slice(0, 12).map((file) => `- ${file.path} (+${file.added ?? 0} −${file.removed ?? 0})`).join("\n");
  let subject = fallback, body = "", source = "heuristic";
  if (llm) {
    const excerpt = files.map((file) => file.patch.split("\n").filter((line) => /^[+-][^+-]/.test(line)).slice(0, 30).join("\n")).join("\n").slice(0, 6000);
    const style = convention.conventional ? "Format: type(scope): summary, in English, lowercase, type among feat, fix, docs, refactor, test, chore, style, perf." : "An imperative sentence in English.";
    try {
      const reply = await Promise.race([
        llm.chat([
          { role: "system", content: `Write a git commit message. ${style} Examples from the repository:\n${subjects.slice(0, 8).join("\n")}\nReply with the subject (at most 72 characters) on the first line, then a blank line, then 1 to 4 "-" bullets explaining why. Nothing else.` },
          { role: "user", content: `Files:\n${bullets}\n\nDiff excerpt:\n${excerpt}` },
        ], { maxTokens: 220, temperature: 0.2 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs)),
      ]);
      const lines = String(reply || "").replace(/^```\w*\n?|```$/g, "").trim().split("\n");
      const first = lines[0]?.replace(/^["'`]|["'`]$/g, "").trim();
      if (first && first.length <= 100 && !/^(voici|here)/i.test(first)) {
        subject = first.slice(0, 72);
        body = lines.slice(1).join("\n").trim();
        source = "ai";
      }
    } catch { /* model missing or slow: heuristic */ }
  }
  return { subject, body, files: files.length, source, convention, branch: diff.branch, base: diff.base, onBase: diff.onBase };
}

// Agent attribution lines (AI co-author, "Generated with" footer) removed, human co-authors kept.
const CREDIT = /^(co-authored-by:.*(claude|codex|copilot|cursor|gemini|anthropic|openai|devin|aider|noreply@anthropic\.com).*|.*generated (with|by) .*(claude|codex|copilot|cursor|gemini|ai).*)$/i;
export function stripAgentCredits(text) {
  return String(text || "").split("\n").filter((line) => !CREDIT.test(line.replace(/^[^\w]+/, "").trim())).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function commitAll(cwd, { subject, body = "", stripCredits = true } = {}) {
  const top = await repoTop(cwd);
  if (!top) throw new Error("This folder is not a git repository.");
  const title = String(subject || "").trim();
  if (!title) throw new Error("Commit message required.");
  if (!(await git(top, ["status", "--porcelain"])).trim()) throw new Error("Nothing to commit.");
  const message = [title, stripCredits ? stripAgentCredits(body) : String(body || "").trim()].filter(Boolean).join("\n\n");
  await git(top, ["add", "-A"], { timeout: 60000 });
  await git(top, ["commit", "-q", "-m", message], { timeout: 60000 });
  return { commit: (await git(top, ["rev-parse", "--short", "HEAD"])).trim(), subject: title };
}

export async function pushBranch(cwd) {
  const state = await repoState(cwd);
  if (!state.repo) throw new Error("This folder is not a git repository.");
  if (state.branch === "HEAD") throw new Error("No branch checked out: cannot push.");
  if (!state.remote) throw new Error('No "origin" remote repository.');
  await git(state.top, ["push", ...(state.upstream ? [] : ["-u"]), "origin", state.branch], { timeout: 120000 });
  if (!state.upstream) {
    // push -u cannot write the settings of a repository larger than an untrusted project (project-sandbox.js).
    await git(state.top, ["config", `branch.${state.branch}.remote`, "origin"], { allowFail: true });
    await git(state.top, ["config", `branch.${state.branch}.merge`, `refs/heads/${state.branch}`], { allowFail: true });
  }
  return { pushed: true, branch: state.branch };
}
