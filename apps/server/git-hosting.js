// SPDX-License-Identifier: AGPL-3.0-only
// GitHub pull requests via the machine's gh CLI: no key stored by Noyau.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { splitPatch, parseNumstat } from "./agent-changes.js";
import { repoState, stripAgentCredits } from "./git-review.js";

const execFileAsync = promisify(execFile);
const PR_FIELDS = "number,title,headRefName,baseRefName,state,isDraft,author,updatedAt,createdAt,url,reviewDecision,statusCheckRollup,mergeable,additions,deletions,headRefOid,labels";
const DETAIL_FIELDS = `${PR_FIELDS},body,mergeStateStatus,reviews,comments,commits,files,changedFiles,reviewRequests,latestReviews`;

// gh runs git in the project folder with Noyau's rights, and agents can write that folder's .git/config: settings that run
// a program are overridden from the environment (command scope wins over the repository's own config).
const NEUTRAL_GIT = [["core.hooksPath", "/dev/null"], ["core.fsmonitor", "false"], ["core.sshCommand", "ssh"], ["core.pager", "cat"], ["core.editor", "true"], ["credential.helper", ""], ["diff.external", ""], ["protocol.ext.allow", "never"], ["uploadpack.packObjectsHook", ""]];
const neutralGitEnv = () => ({
  GIT_CONFIG_COUNT: String(NEUTRAL_GIT.length),
  ...Object.fromEntries(NEUTRAL_GIT.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])),
});

export function ghRunner(run = execFileAsync) {
  return async (cwd, args, { timeout = 30000, allowFail = false } = {}) => {
    try {
      const { stdout } = await run("gh", args, { cwd, timeout, maxBuffer: 40 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GH_NO_UPDATE_NOTIFIER: "1", ...neutralGitEnv() } });
      return stdout;
    } catch (error) {
      if (allowFail) return null;
      if (error.code === "ENOENT") throw Object.assign(new Error("GitHub CLI (gh) is not installed on this machine."), { statusCode: 501, missing: true });
      const detail = String(error.stderr || error.message || "").trim().split("\n").filter(Boolean).slice(-2).join(" ");
      throw new Error(detail || "gh command failed.");
    }
  };
}

const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };

export async function ghStatus({ gh = ghRunner(), cwd = os.homedir() } = {}) {
  const version = await gh(cwd, ["--version"], { allowFail: true, timeout: 8000 });
  if (version === null) return { installed: false, authenticated: false };
  const login = (await gh(cwd, ["api", "user", "-q", ".login"], { allowFail: true, timeout: 12000 }))?.trim() || null;
  return { installed: true, version: version.match(/(\d+\.\d+\.\d+)/)?.[1] || null, authenticated: Boolean(login), login };
}

// Aggregate of CI checks (CheckRun and StatusContext have different fields).
export function summarizeChecks(rollup) {
  const items = (Array.isArray(rollup) ? rollup : []).map((item) => {
    const name = item.name || item.context || "check";
    const raw = String(item.conclusion || item.state || item.status || "").toUpperCase();
    const running = item.status && item.status !== "COMPLETED" && !item.conclusion;
    const state = running || ["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS"].includes(raw) ? "pending"
      : ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(raw) ? "passed"
      : ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(raw) ? "failed" : "pending";
    const url = item.detailsUrl || item.targetUrl || null;
    return { name, workflow: item.workflowName || null, state, conclusion: raw || null, url, runId: url?.match(/\/actions\/runs\/(\d+)/)?.[1] || null };
  });
  const count = (state) => items.filter((item) => item.state === state).length;
  const failed = count("failed"), pending = count("pending"), passed = count("passed");
  return { total: items.length, passed, failed, pending, state: !items.length ? "none" : failed ? "failed" : pending ? "pending" : "passed", items };
}

export function shapePr(pr) {
  return {
    number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: Boolean(pr.isDraft),
    author: pr.author?.login || null, head: pr.headRefName, base: pr.baseRefName, headOid: pr.headRefOid || null,
    updatedAt: pr.updatedAt, createdAt: pr.createdAt, reviewDecision: pr.reviewDecision || null,
    mergeable: pr.mergeable || null, additions: pr.additions ?? null, deletions: pr.deletions ?? null,
    labels: (pr.labels || []).map((label) => label.name), checks: summarizeChecks(pr.statusCheckRollup),
  };
}

export async function listPullRequests(cwd, { state = "open", search = "", limit = 50, gh = ghRunner() } = {}) {
  const allowed = ["open", "closed", "merged", "all"].includes(state) ? state : "open";
  const args = ["pr", "list", "--state", allowed, "--limit", String(Math.min(Number(limit) || 50, 100)), "--json", PR_FIELDS];
  if (search) args.push("--search", String(search).slice(0, 200));
  return (json(await gh(cwd, args), []) || []).map(shapePr);
}

// gh's wording for a project it cannot list, as a code the picker can explain instead of a raw English line.
export function pullRequestListError(error) {
  if (error?.missing) return error;
  const text = String(error?.message || "");
  const tag = (code, message) => Object.assign(new Error(message), { statusCode: 409, publicCode: code });
  if (/not a git repository|pas un dépôt git|failed to run git/i.test(text)) return tag("no-repo", "This folder is not a Git repository.");
  if (/no git remotes found/i.test(text)) return tag("no-remote", "This project has no remote repository.");
  // Checked before the login case: gh also suggests « gh auth login » for a remote on another host.
  if (/known GitHub host/i.test(text)) return tag("not-github", "This project's remote repository is not on GitHub.");
  if (/gh auth login|GH_TOKEN|HTTP 401|authentication required/i.test(text)) return tag("gh-auth", "GitHub CLI is not signed in on this machine.");
  return error;
}

export async function pullRequestRepo(cwd, { gh = ghRunner() } = {}) {
  return (await gh(cwd, ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { allowFail: true, timeout: 12000 }))?.trim() || null;
}

export async function pullRequestForBranch(cwd, branch, { gh = ghRunner() } = {}) {
  if (!branch || branch === "HEAD") return null;
  const text = await gh(cwd, ["pr", "view", branch, "--json", PR_FIELDS], { allowFail: true });
  return text ? shapePr(json(text, {})) : null;
}

// One PR as a board card shows it: size, CI, review, and the merge commit once merged.
export async function pullRequestSummary(cwd, pr, { gh = ghRunner() } = {}) {
  const raw = json(await gh(cwd, ["pr", "view", number(pr), "--json", `${PR_FIELDS},mergeCommit,mergedAt`]), null);
  return raw?.number ? { ...shapePr(raw), mergeCommit: raw.mergeCommit?.oid || null, mergedAt: raw.mergedAt || null } : null;
}

const number = (value) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw Object.assign(new Error("Invalid PR number."), { statusCode: 400 });
  return String(parsed);
};

async function repoSlug(cwd, gh) {
  const text = await gh(cwd, ["repo", "view", "--json", "owner,name"]);
  const repo = json(text, {});
  return { owner: repo.owner?.login, name: repo.name };
}

// Files marked "viewed" on GitHub (GraphQL), to collapse what was already reviewed.
async function viewedStates(cwd, pr, gh) {
  try {
    const { owner, name } = await repoSlug(cwd, gh);
    const query = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){id files(first:100){nodes{path viewerViewedState}}}}}";
    const out = json(await gh(cwd, ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `number=${pr}`]), {});
    const node = out?.data?.repository?.pullRequest;
    return { id: node?.id || null, viewed: Object.fromEntries((node?.files?.nodes || []).map((file) => [file.path, file.viewerViewedState])) };
  } catch { return { id: null, viewed: {} }; }
}

export async function pullRequestDetail(cwd, pr, { gh = ghRunner() } = {}) {
  const id = number(pr);
  const [text, viewer] = await Promise.all([gh(cwd, ["pr", "view", id, "--json", DETAIL_FIELDS]), gh(cwd, ["api", "user", "-q", ".login"], { allowFail: true })]);
  const raw = json(text, null);
  if (!raw) throw new Error("PR not found.");
  const { id: nodeId, viewed } = await viewedStates(cwd, id, gh);
  return {
    ...shapePr(raw), body: raw.body || "", nodeId, viewer: viewer?.trim() || null,
    mergeState: raw.mergeStateStatus || null, changedFiles: raw.changedFiles ?? null,
    reviews: (raw.reviews || []).map((review) => ({ author: review.author?.login, state: review.state, body: review.body, at: review.submittedAt })),
    latestReviews: (raw.latestReviews || []).map((review) => ({ author: review.author?.login, state: review.state, at: review.submittedAt })),
    comments: (raw.comments || []).map((comment) => ({ author: comment.author?.login, body: comment.body, at: comment.createdAt, url: comment.url })),
    commits: (raw.commits || []).map((commit) => ({ hash: commit.oid, short: commit.oid?.slice(0, 7), subject: commit.messageHeadline, date: commit.committedDate, authors: (commit.authors || []).map((author) => author.login || author.name) })),
    files: (raw.files || []).map((file) => ({ path: file.path, added: file.additions, removed: file.deletions, viewed: viewed[file.path] || "UNVIEWED" })),
    reviewRequests: (raw.reviewRequests || []).map((request) => request.login || request.name || request.slug).filter(Boolean),
  };
}

/** Text of a file at the tip of a branch on GitHub, or null when the branch does not have it. */
export async function branchFile(cwd, branch, file, { gh = ghRunner() } = {}) {
  const ref = encodeURIComponent(`refs/heads/${branch}`);
  try { return await gh(cwd, ["api", `repos/{owner}/{repo}/contents/${encodeURIComponent(file)}?ref=${ref}`, "-H", "Accept: application/vnd.github.raw+json"]); }
  catch (error) { if (/HTTP 404/.test(error.message)) return null; throw error; }
}

export async function pullRequestDiff(cwd, pr, { gh = ghRunner() } = {}) {
  return patchFiles(await gh(cwd, ["pr", "diff", number(pr), "--color", "never"], { timeout: 60000 }));
}

// Unified diff of a whole PR, split per file in the shape the diff viewer expects.
export function patchFiles(patch) {
  const patches = splitPatch(patch);
  // gh pr diff has no --numstat: count the lines of each hunk.
  const numstat = [...patches.entries()].map(([file, text]) => {
    const lines = text.split("\n");
    return `${lines.filter((line) => /^\+(?!\+\+ )/.test(line)).length}\t${lines.filter((line) => /^-(?!-- )/.test(line)).length}\t${file}`;
  }).join("\n");
  return { files: parseNumstat(numstat).map((file) => {
    const text = patches.get(file.path) || "";
    return { ...file, patch: text, status: /^new file mode/m.test(text) ? "added" : /^deleted file mode/m.test(text) ? "deleted" : /^rename from/m.test(text) ? "renamed" : "modified" };
  }) };
}

async function withJsonFile(payload, action) {
  const file = path.join(os.tmpdir(), `noyau-gh-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  await fs.writeFile(file, JSON.stringify(payload), { mode: 0o600 });
  try { return await action(file); } finally { await fs.rm(file, { force: true }).catch(() => {}); }
}

// Review request from the UI, checked once for gh and the connected-account clients: kind, summary and line comments (GitHub REST shape).
export function reviewPayload({ event = "COMMENT", body = "", comments = [] } = {}) {
  const kind = { approve: "APPROVE", "request-changes": "REQUEST_CHANGES", comment: "COMMENT" }[String(event).toLowerCase()] || String(event).toUpperCase();
  if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(kind)) throw Object.assign(new Error("Invalid review type."), { statusCode: 400 });
  const lines = (Array.isArray(comments) ? comments : []).slice(0, 100).filter((comment) => comment?.path && Number(comment.line) > 0 && String(comment.body || "").trim())
    .map((comment) => {
      const side = comment.side === "LEFT" ? "LEFT" : "RIGHT";
      const start = Number(comment.startLine);
      return { path: String(comment.path), line: Number(comment.line), side, ...(start > 0 && start < Number(comment.line) ? { start_line: start, start_side: side } : {}), body: String(comment.body).slice(0, 20000) };
    });
  if (kind !== "APPROVE" && !String(body).trim() && !lines.length) throw Object.assign(new Error("Add a comment to your review."), { statusCode: 400 });
  return { kind, body: String(body || "").slice(0, 60000), lines };
}

// Review: approve, request changes or comment, with line comments in a single submission.
export async function submitReview(cwd, pr, { event = "COMMENT", body = "", comments = [], commit = null } = {}, { gh = ghRunner() } = {}) {
  const id = number(pr);
  const { kind, body: text, lines } = reviewPayload({ event, body, comments });
  const payload = { event: kind, body: text, comments: lines, ...(commit ? { commit_id: commit } : {}) };
  const out = await withJsonFile(payload, (file) => gh(cwd, ["api", "-X", "POST", `repos/{owner}/{repo}/pulls/${id}/reviews`, "--input", file]));
  const review = json(out, {});
  return { submitted: true, id: review.id || null, state: review.state || kind, url: review.html_url || null };
}

export async function commentPullRequest(cwd, pr, body, { gh = ghRunner() } = {}) {
  const text = String(body || "").trim();
  if (!text) throw new Error("Commentaire vide.");
  await gh(cwd, ["pr", "comment", number(pr), "--body", text.slice(0, 60000)]);
  return { commented: true };
}

// Merge: refused if the head moved since reading (new commits not yet reviewed).
export async function mergePullRequest(cwd, pr, { method = "squash", auto = false, deleteBranch = true, expectedHead = null, stripCredits = true } = {}, { gh = ghRunner() } = {}) {
  const id = number(pr);
  const how = ["squash", "merge", "rebase"].includes(method) ? method : "squash";
  const current = json(await gh(cwd, ["pr", "view", id, "--json", "headRefOid,state,title,commits,body,number"]), {});
  if (current.state !== "OPEN") throw new Error("This pull request is no longer open.");
  if (expectedHead && current.headRefOid && current.headRefOid !== expectedHead) throw Object.assign(new Error("New commits arrived since your review: reload the PR before merging."), { conflict: true, head: current.headRefOid });
  // --repo: gh only deletes the remote branch and never checks out or pulls locally (filters and hooks of the worktree).
  const repo = await pullRequestRepo(cwd, { gh });
  if (!repo) throw new Error("GitHub repository not found for this project.");
  const args = ["pr", "merge", id, `--${how}`, "--repo", repo];
  if (current.headRefOid) args.push("--match-head-commit", current.headRefOid);
  if (auto) args.push("--auto");
  if (deleteBranch && !auto) args.push("--delete-branch");
  if (stripCredits && how !== "rebase") {
    const source = how === "squash" ? (current.commits || []).map((commit) => [commit.messageHeadline, commit.messageBody].filter(Boolean).join("\n")).join("\n\n") : current.body || "";
    args.push("--subject", `${current.title} (#${current.number})`, "--body", mergeMessage(source));
  }
  await gh(cwd, args, { timeout: 120000 });
  return { merged: !auto, auto: Boolean(auto), method: how, number: Number(id) };
}

export const mergeMessage = (source) => stripAgentCredits(source).slice(0, 60000);

export async function setFileViewed(cwd, pr, file, viewed, { gh = ghRunner() } = {}) {
  const { id } = await viewedStates(cwd, number(pr), gh);
  if (!id) throw new Error("PR not found on GitHub.");
  const mutation = viewed
    ? "mutation($id:ID!,$path:String!){markFileAsViewed(input:{pullRequestId:$id,path:$path}){clientMutationId}}"
    : "mutation($id:ID!,$path:String!){unmarkFileAsViewed(input:{pullRequestId:$id,path:$path}){clientMutationId}}";
  await gh(cwd, ["api", "graphql", "-f", `query=${mutation}`, "-f", `id=${id}`, "-f", `path=${String(file)}`]);
  return { path: file, viewed: Boolean(viewed) };
}

export async function pullRequestAction(cwd, pr, action, value, { gh = ghRunner() } = {}) {
  const id = number(pr);
  if (action === "ready") await gh(cwd, ["pr", "ready", id]);
  else if (action === "draft") await gh(cwd, ["pr", "ready", id, "--undo"]);
  else if (action === "close") await gh(cwd, ["pr", "close", id]);
  else if (action === "reopen") await gh(cwd, ["pr", "reopen", id]);
  else if (action === "reviewers") {
    const list = String(value || "").split(/[\s,]+/).map((name) => name.replace(/^@/, "")).filter((name) => /^[\w.-]+(\/[\w.-]+)?$/.test(name));
    if (!list.length) throw new Error("Indique au moins un relecteur.");
    await gh(cwd, ["pr", "edit", id, "--add-reviewer", list.join(",")]);
  } else if (action === "rerun") {
    if (!/^\d+$/.test(String(value || ""))) throw new Error("Invalid CI run.");
    await gh(cwd, ["run", "rerun", String(value), "--failed"]);
  } else throw new Error("Unknown action.");
  return { ok: true, action };
}

// Creation: pushes the branch then opens the PR (or finds the existing one).
export async function createPullRequest(cwd, { title, body = "", base = null, draft = false, stripCredits = true } = {}, { gh = ghRunner() } = {}) {
  const state = await repoState(cwd);
  if (!state.repo) throw new Error("This folder is not a git repository.");
  if (state.onBase) throw new Error(`You are on ${state.branch}. Open the pull request from a different branch.`);
  const existing = await pullRequestForBranch(state.top, state.branch, { gh });
  if (existing && existing.state === "OPEN") return { ...existing, created: false };
  const args = ["pr", "create", "--head", state.branch, "--base", base || state.base];
  if (title) args.push("--title", String(title).slice(0, 250), "--body", (stripCredits ? stripAgentCredits(body) : String(body || "")).slice(0, 60000));
  else args.push("--fill");
  if (draft) args.push("--draft");
  const out = await gh(state.top, args, { timeout: 60000 });
  const url = out.split("\n").find((line) => /^https?:\/\//.test(line.trim()))?.trim() || out.trim();
  return { url, number: Number(url.match(/\/pull\/(\d+)/)?.[1]) || null, created: true, title, head: state.branch, base: base || state.base };
}
