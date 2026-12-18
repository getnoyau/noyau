// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ghFeedback, githubClient, gitlabClient, retryAfterMs, tailLog, validBranch, validRepoPath } from "./git-provider-api.js";

const TOKEN = "ghp_testtoken_0123456789abcdef";
const json = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...(init.headers || {}) }, ...init });

// Fake provider: routes are "METHOD path" -> handler(url, init); every call is recorded.
function mockFetch(routes) {
  const calls = [];
  const fetchFn = async (href, init = {}) => {
    const url = new URL(href);
    calls.push({ href, url, init });
    const key = `${init.method || "GET"} ${url.origin}${url.pathname}`;
    const handler = routes[key];
    if (!handler) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    return handler(url, init);
  };
  return { fetchFn, calls };
}
const publicLookup = async () => [{ address: "140.82.112.3", family: 4 }];

test("repo paths and branch names are validated strictly", () => {
  assert.equal(validRepoPath("github", "octo/hello.git"), "octo/hello");
  assert.equal(validRepoPath("gitlab", "group/sub/project"), "group/sub/project");
  for (const bad of ["octo", "../etc/passwd", "octo/..", "octo/hello/extra", "-x/y", "octo/hel lo", "octo/a?b"]) assert.throws(() => validRepoPath("github", bad), /Invalid repository/, bad);
  assert.throws(() => validRepoPath("gitlab", "group/../x"), /Invalid repository/);
  assert.equal(validBranch("agent/fix-ci"), "agent/fix-ci");
  for (const bad of ["", "-f", "a..b", "a b", "a/", ".hidden", "a/.b", "x.lock", "HEAD", "a~1", "a:b", "--upload-pack=x"]) assert.throws(() => validBranch(bad), /branch/, bad);
});

test("tailLog keeps the last lines without colors or timestamps", () => {
  const log = Array.from({ length: 100 }, (_, i) => `2024-01-01T00:00:00.0000000Z \x1b[31mline ${i}\x1b[0m`).join("\n");
  const tail = tailLog(log, { lines: 3 });
  assert.equal(tail, "line 97\nline 98\nline 99");
  assert.ok(tailLog("x".repeat(10_000), { chars: 100 }).length <= 101);
});

test("GitHub: user, paginated repos, token only in the Authorization header", async () => {
  const { fetchFn, calls } = mockFetch({
    "GET https://api.github.com/user": () => json({ login: "octo", name: "Octo Cat" }),
    "GET https://api.github.com/user/repos": (url) => json(
      [{ full_name: `octo/repo-${url.searchParams.get("page")}`, name: "r", private: true, default_branch: "main", html_url: "https://github.com/octo/r" }],
      { headers: url.searchParams.get("page") === "1" ? { link: '<https://api.github.com/user/repos?page=2>; rel="next"' } : {} },
    ),
  });
  const api = githubClient({ token: TOKEN, fetchFn });
  assert.deepEqual(await api.user(), { login: "octo", name: "Octo Cat" });
  const first = await api.repos({ page: 1 });
  assert.equal(first.hasMore, true);
  assert.equal(first.repos[0].path, "octo/repo-1");
  assert.equal((await api.repos({ page: 2 })).hasMore, false);
  for (const call of calls) {
    assert.equal(call.init.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(call.init.redirect, "manual");
    assert.ok(!call.href.includes(TOKEN));
  }
});

test("GitHub: a rejected token reads as such, without echoing it", async () => {
  const { fetchFn } = mockFetch({ "GET https://api.github.com/user": () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 }) });
  await assert.rejects(githubClient({ token: TOKEN, fetchFn }).user(), (error) => /Token rejected/.test(error.message) && !error.message.includes(TOKEN));
});

test("GitHub: redirects are not followed with the token", async () => {
  const { fetchFn, calls } = mockFetch({ "GET https://api.github.com/user": () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }) });
  await assert.rejects(githubClient({ token: TOKEN, fetchFn }).user(), /redirect/);
  assert.equal(calls.length, 1);
});

test("GitHub: protection comes from the branch flag or a ruleset", async () => {
  const { fetchFn } = mockFetch({
    "GET https://api.github.com/repos/octo/hello/branches/main": () => json({ name: "main", protected: true }),
    "GET https://api.github.com/repos/octo/hello/branches/agent%2Fx": () => json({ name: "agent/x", protected: false }),
    "GET https://api.github.com/repos/octo/hello/rules/branches/agent%2Fx": () => json([]),
    "GET https://api.github.com/repos/octo/hello/rules/branches/release%2F1": () => json([{ type: "pull_request" }]),
  });
  const api = githubClient({ token: TOKEN, fetchFn });
  assert.equal(await api.branchProtected("octo/hello", "main"), true);
  assert.equal(await api.branchProtected("octo/hello", "agent/x"), false);
  assert.equal(await api.branchProtected("octo/hello", "release/1"), true);
});

const githubPrNode = {
  number: 7, title: "Fix", url: "https://github.com/octo/hello/pull/7", state: "OPEN", isDraft: false, headRefName: "agent/x", baseRefName: "main",
  headRefOid: "abc", updatedAt: "2024-01-01", createdAt: "2024-01-01", author: { login: "octo" }, reviewDecision: null, mergeable: "MERGEABLE",
  additions: 1, deletions: 2, labels: { nodes: [] },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
    { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/octo/hello/actions/runs/1/job/55", databaseId: 55, checkSuite: { workflowRun: { workflow: { name: "CI" } } } },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/octo/hello/actions/runs/1/job/56", databaseId: 56 },
    { __typename: "StatusContext", context: "deploy", state: "PENDING", targetUrl: null },
  ] } } } }] },
};

test("GitHub: PR list maps checks, feedback carries failed logs and unresolved threads", async () => {
  const { fetchFn, calls } = mockFetch({
    "POST https://api.github.com/graphql": (_url, init) => {
      const body = JSON.parse(init.body);
      if (/pullRequests\(first:50/.test(body.query)) return json({ data: { repository: { pullRequests: { nodes: [githubPrNode] } } } });
      return json({ data: { repository: { pullRequest: {
        ...githubPrNode,
        reviewThreads: { nodes: [
          { isResolved: false, isOutdated: false, path: "src/a.js", line: 3, comments: { nodes: [{ author: { login: "rev" }, body: "Rename this", url: "u1" }] } },
          { isResolved: true, path: "src/b.js", line: 1, comments: { nodes: [{ author: { login: "rev" }, body: "done", url: "u2" }] } },
        ] },
        reviews: { nodes: [{ author: { login: "rev" }, state: "CHANGES_REQUESTED", body: "Please add tests" }] },
      } } } });
    },
    "GET https://api.github.com/repos/octo/hello/actions/jobs/55/logs": () => new Response(null, { status: 302, headers: { location: "https://pipelines.example.net/log?sig=1" } }),
    "GET https://pipelines.example.net/log": () => new Response("setup\nnpm test\nError: expected 1 to equal 2\n"),
  });
  const api = githubClient({ token: TOKEN, fetchFn, lookup: publicLookup });
  const [pr] = await api.listPrs("octo/hello");
  assert.equal(pr.number, 7);
  assert.equal(pr.checks.state, "failed");
  assert.equal(pr.checks.total, 3);
  const feedback = await api.feedback("octo/hello", 7);
  assert.equal(feedback.checks.failed.length, 1);
  assert.equal(feedback.checks.failed[0].name, "test");
  assert.equal(feedback.checks.failed[0].workflow, "CI");
  assert.match(feedback.checks.failed[0].log, /expected 1 to equal 2/);
  assert.equal(feedback.threads.length, 1);
  assert.equal(feedback.threads[0].path, "src/a.js");
  assert.equal(feedback.changesRequested[0].body, "Please add tests");
  // The signed log URL is fetched without the token.
  const logCall = calls.find((call) => call.url.hostname === "pipelines.example.net");
  assert.equal(logCall.init.headers, undefined);
});

test("GitHub: creating a PR posts head, base and draft", async () => {
  let sent = null;
  const { fetchFn } = mockFetch({ "POST https://api.github.com/repos/octo/hello/pulls": (_url, init) => { sent = JSON.parse(init.body); return json({ number: 9, html_url: "https://github.com/octo/hello/pull/9", title: sent.title }, { status: 201 }); } });
  const out = await githubClient({ token: TOKEN, fetchFn }).createPr("octo/hello", { head: "agent/x", base: "main", title: "T", body: "B", draft: true });
  assert.deepEqual(sent, { title: "T", head: "agent/x", base: "main", body: "B", draft: true });
  assert.equal(out.number, 9);
});

test("gh path feedback reuses the same shaping", async () => {
  const gh = async (_cwd, args) => {
    if (args[0] === "repo") return JSON.stringify({ owner: { login: "octo" }, name: "hello" });
    if (args[1] === "graphql") return JSON.stringify({ data: { repository: { pullRequest: { ...githubPrNode, reviewThreads: { nodes: [] }, reviews: { nodes: [] } } } } });
    if (/actions\/jobs\/55\/logs/.test(args[1])) return "boom\n";
    return "";
  };
  const feedback = await ghFeedback("/tmp", 7, { gh });
  assert.equal(feedback.checks.failed[0].log, "boom");
});

const GL = "https://gitlab.example.com";
test("GitLab: private-token header, project search, protected wildcard rules", async () => {
  const { fetchFn, calls } = mockFetch({
    [`GET ${GL}/api/v4/user`]: () => json({ username: "tanuki", name: "Tanuki" }),
    [`GET ${GL}/api/v4/projects`]: (url) => json([{ path_with_namespace: "grp/app", name: "app", visibility: "private", default_branch: "main", web_url: `${GL}/grp/app` }], { headers: url.searchParams.get("page") === "1" ? { "x-next-page": "2" } : {} }),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/protected_branches`]: () => json([{ name: "main" }, { name: "release/*" }]),
  });
  const api = gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: publicLookup });
  assert.deepEqual(await api.user(), { login: "tanuki", name: "Tanuki" });
  const repos = await api.repos({ page: 1, search: "app" });
  assert.equal(repos.hasMore, true);
  assert.equal(repos.repos[0].path, "grp/app");
  assert.equal(calls[1].url.searchParams.get("search"), "app");
  assert.equal(await api.branchProtected("grp/app", "release/2.0"), true);
  assert.equal(await api.branchProtected("grp/app", "agent/x"), false);
  for (const call of calls) { assert.equal(call.init.headers["private-token"], TOKEN); assert.equal(call.init.headers.authorization, undefined); }
});

test("GitLab: every call re-checks the server address", async () => {
  const { fetchFn, calls } = mockFetch({ [`GET ${GL}/api/v4/user`]: () => json({ username: "tanuki" }) });
  const api = gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: async () => [{ address: "10.0.0.8", family: 4 }] });
  await assert.rejects(api.user(), (error) => error.statusCode === 403);
  assert.equal(calls.length, 0);
});

test("GitLab: MR feedback lists failed jobs with log tails and unresolved discussions", async () => {
  const mr = { iid: 3, title: "MR", web_url: `${GL}/grp/app/-/merge_requests/3`, state: "opened", source_branch: "agent/x", target_branch: "main", head_pipeline: { id: 11 } };
  const { fetchFn } = mockFetch({
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests/3`]: () => json(mr),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests/3/discussions`]: () => json([
      { notes: [{ id: 1, body: "Fix the null case", author: { username: "rev" }, resolvable: true, resolved: false, position: { new_path: "lib/x.rb", new_line: 12 } }] },
      { notes: [{ id: 2, body: "ok", author: { username: "rev" }, resolvable: true, resolved: true }] },
      { notes: [{ id: 3, body: "assigned", system: true, resolvable: false }] },
    ]),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/pipelines/11/jobs`]: () => json([
      { id: 21, name: "rspec", stage: "test", status: "failed", allow_failure: false, web_url: `${GL}/grp/app/-/jobs/21` },
      { id: 22, name: "rubocop", stage: "lint", status: "failed", allow_failure: true, web_url: "x" },
      { id: 23, name: "build", stage: "build", status: "success", web_url: "y" },
    ]),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/jobs/21/trace`]: () => new Response("\x1b[32mrunning\x1b[0m\nFailure: 1 example failed\n"),
  });
  const feedback = await gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: publicLookup }).feedback("grp/app", 3);
  assert.equal(feedback.checks.state, "failed");
  assert.deepEqual(feedback.checks.failed.map((job) => job.name), ["rspec"]);
  assert.match(feedback.checks.failed[0].log, /1 example failed/);
  assert.equal(feedback.threads.length, 1);
  assert.equal(feedback.threads[0].path, "lib/x.rb");
  assert.equal(feedback.threads[0].line, 12);
});

test("GitLab: MR list with pipeline status, draft MR gets the Draft prefix", async () => {
  let sent = null;
  const { fetchFn } = mockFetch({
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests`]: () => json([{ iid: 3, title: "MR", state: "opened", source_branch: "agent/x", target_branch: "main", author: { username: "t" }, labels: ["bug"] }]),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests/3/pipelines`]: () => json([{ id: 11, status: "running", web_url: "p" }]),
    [`POST ${GL}/api/v4/projects/grp%2Fapp/merge_requests`]: (_url, init) => { sent = JSON.parse(init.body); return json({ iid: 4, web_url: "w", title: sent.title }, { status: 201 }); },
  });
  const api = gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: publicLookup });
  const [mr] = await api.listPrs("grp/app");
  assert.equal(mr.number, 3);
  assert.equal(mr.state, "OPEN");
  assert.equal(mr.checks.state, "pending");
  assert.deepEqual(mr.labels, ["bug"]);
  await api.createPr("grp/app", { head: "agent/x", base: "main", title: "Add", draft: true });
  assert.equal(sent.title, "Draft: Add");
  assert.equal(sent.source_branch, "agent/x");
});

test("GitLab: MR diff is rebuilt into per-file patches", async () => {
  const { fetchFn } = mockFetch({
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests/3/diffs`]: () => json([
      { old_path: "a.txt", new_path: "a.txt", diff: "@@ -1 +1 @@\n-old\n+new\n" },
      { old_path: "b.txt", new_path: "b.txt", new_file: true, diff: "@@ -0,0 +1 @@\n+hi\n" },
    ]),
  });
  const { files } = await gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: publicLookup }).prDiff("grp/app", 3);
  assert.deepEqual(files.map((file) => [file.path, file.added, file.removed, file.status]), [["a.txt", 1, 1, "modified"], ["b.txt", 1, 0, "added"]]);
});

test("watch snapshots: GitLab MR state, conflicts, jobs and note ids; GitHub reviews and comments with ids", async () => {
  const mr = { iid: 3, title: "MR", web_url: `${GL}/grp/app/-/merge_requests/3`, state: "opened", sha: "abc", has_conflicts: true, source_branch: "agent/x", target_branch: "main", head_pipeline: { id: 11 } };
  const { fetchFn } = mockFetch({
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests/3`]: () => json(mr),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/merge_requests/3/discussions`]: () => json([{ notes: [{ id: 5, body: "Why?", author: { username: "rev" }, created_at: "t" }, { id: 6, system: true, body: "added 1 commit" }] }]),
    [`GET ${GL}/api/v4/projects/grp%2Fapp/pipelines/11/jobs`]: () => json([{ id: 21, name: "rspec", status: "failed", web_url: "j" }]),
  });
  const snap = await gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: publicLookup }).watchSnapshot("grp/app", 3);
  assert.equal(snap.state, "OPEN");
  assert.equal(snap.mergeable, "CONFLICTING");
  assert.equal(snap.head, "abc");
  assert.equal(snap.checks.state, "failed");
  assert.deepEqual(snap.feedback, [{ kind: "comment", id: 5, author: "rev", body: "Why?", at: "t", url: `${mr.web_url}#note_5` }]);

  const gh = mockFetch({
    "POST https://api.github.com/graphql": () => json({ data: { repository: { pullRequest: {
      number: 8, title: "T", url: "https://github.com/o/r/pull/8", state: "MERGED", mergeable: "UNKNOWN", headRefOid: "h1", headRefName: "f", baseRefName: "main",
      commits: { nodes: [] },
      reviews: { nodes: [{ id: "R1", author: { login: "ann" }, state: "CHANGES_REQUESTED", body: "", submittedAt: "t" }] },
      comments: { nodes: [{ id: "C1", author: { login: "bob" }, body: "x".repeat(5000), createdAt: "t", url: "u" }] },
      reviewThreads: { nodes: [{ isResolved: true, comments: { nodes: [{ id: "C2", author: { login: "bob" }, body: "done", createdAt: "t" }] } }] },
    } } } }),
  });
  const pr = await githubClient({ token: TOKEN, fetchFn: gh.fetchFn }).watchSnapshot("o/r", 8);
  assert.equal(pr.state, "MERGED");
  assert.deepEqual(pr.feedback.map((item) => item.id), ["R1", "C1"]);
  assert.equal(pr.feedback[1].body.length, 2000);
});

test("rate limits carry how long to wait", async () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(retryAfterMs(new Headers({ "retry-after": "30" }), now), 30_000);
  assert.equal(retryAfterMs(new Headers({ "x-ratelimit-reset": String(now / 1000 + 120) }), now), 120_000);
  assert.equal(retryAfterMs(new Headers({}), now), null);
  const { fetchFn } = mockFetch({ "GET https://api.github.com/user": () => new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "9999999999" } }) });
  await assert.rejects(githubClient({ token: TOKEN, fetchFn }).user(), (error) => error.statusCode === 429 && error.rateLimited && error.retryAfterMs > 0);
});

const body = (init) => JSON.parse(init.body);
const HEAD = "a".repeat(40);

test("GitHub: review, comment and file viewed go through the account", async () => {
  const sent = {};
  const { fetchFn } = mockFetch({
    "POST https://api.github.com/repos/o/r/pulls/8/reviews": (_url, init) => { sent.review = body(init); return json({ id: 1, state: "APPROVED", html_url: "u" }); },
    "POST https://api.github.com/repos/o/r/issues/8/comments": (_url, init) => { sent.comment = body(init); return json({ id: 2 }, { status: 201 }); },
    "POST https://api.github.com/graphql": (_url, init) => { const { query, variables } = body(init); (sent.graphql ||= []).push({ query, variables }); return json({ data: { repository: { pullRequest: { id: "PR_1" } } } }); },
  });
  const api = githubClient({ token: TOKEN, fetchFn });
  await api.review("o/r", 8, { event: "approve", body: "", commit: HEAD, comments: [{ path: "a.js", line: 4, startLine: 2, side: "RIGHT", body: "nit" }] });
  assert.deepEqual(sent.review, { event: "APPROVE", body: "", comments: [{ path: "a.js", line: 4, side: "RIGHT", start_line: 2, start_side: "RIGHT", body: "nit" }], commit_id: HEAD });
  await assert.rejects(api.review("o/r", 8, { event: "comment", body: " " }), (error) => error.statusCode === 400);
  await api.comment("o/r", 8, "Thanks");
  assert.deepEqual(sent.comment, { body: "Thanks" });
  await assert.rejects(api.comment("o/r", 8, ""), (error) => error.statusCode === 400);
  assert.deepEqual(await api.setViewed("o/r", 8, "a.js", true), { path: "a.js", viewed: true });
  assert.match(sent.graphql[1].query, /markFileAsViewed/);
  assert.deepEqual(sent.graphql[1].variables, { id: "PR_1", path: "a.js" });
});

test("GitHub: merge strips agent credits, refuses a moved head, deletes only same-repo branches; auto-merge by GraphQL", async () => {
  const repo = { full_name: "o/r", default_branch: "main" };
  const pull = { number: 8, title: "Add x", body: "", state: "open", node_id: "PR_1", head: { sha: HEAD, ref: "agent/x", repo }, base: { repo } };
  const calls = [];
  const { fetchFn } = mockFetch({
    "GET https://api.github.com/repos/o/r/pulls/8": () => json(pull),
    "GET https://api.github.com/repos/o/r/pulls/8/commits": () => json([{ commit: { message: "feat: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>" } }]),
    "PUT https://api.github.com/repos/o/r/pulls/8/merge": (_url, init) => { calls.push(["merge", body(init)]); return json({ merged: true }); },
    "DELETE https://api.github.com/repos/o/r/git/refs/heads/agent%2Fx": () => { calls.push(["delete"]); return new Response(null, { status: 204 }); },
    "POST https://api.github.com/graphql": (_url, init) => { calls.push(["graphql", body(init).variables]); return json({ data: {} }); },
  });
  const api = githubClient({ token: TOKEN, fetchFn });
  await assert.rejects(api.merge("o/r", 8, { expectedHead: "b".repeat(40) }), (error) => error.statusCode === 409 && error.conflict && error.head === HEAD);
  assert.equal(calls.length, 0);
  assert.deepEqual(await api.merge("o/r", 8, { method: "squash", expectedHead: HEAD }), { merged: true, auto: false, method: "squash", number: 8 });
  assert.deepEqual(calls[0], ["merge", { merge_method: "squash", sha: HEAD, commit_title: "Add x (#8)", commit_message: "feat: x" }]);
  assert.deepEqual(calls[1], ["delete"]);
  calls.length = 0;
  assert.equal((await api.merge("o/r", 8, { method: "rebase", auto: true })).auto, true);
  assert.deepEqual(calls, [["graphql", { id: "PR_1", method: "REBASE", head: HEAD, title: null, body: null }]]);
});

test("GitHub: a merge refused for a moved head reads as a conflict; close and re-run failed jobs", async () => {
  const pull = { number: 8, title: "T", state: "open", node_id: "PR_1", head: { sha: HEAD, ref: "f", repo: { full_name: "fork/r" } }, base: { repo: { full_name: "o/r" } } };
  const done = [];
  const { fetchFn } = mockFetch({
    "GET https://api.github.com/repos/o/r/pulls/8": () => json(pull),
    "PUT https://api.github.com/repos/o/r/pulls/8/merge": () => json({ message: "Head branch was modified" }, { status: 409 }),
    "PATCH https://api.github.com/repos/o/r/pulls/8": (_url, init) => { done.push(body(init)); return json({}); },
    "GET https://api.github.com/repos/o/r/actions/runs": (url) => { done.push(url.searchParams.get("head_sha")); return json({ workflow_runs: [{ id: 5, conclusion: "failure" }, { id: 6, conclusion: "success" }] }); },
    "POST https://api.github.com/repos/o/r/actions/runs/5/rerun-failed-jobs": () => { done.push("rerun 5"); return new Response("", { status: 201 }); },
  });
  const api = githubClient({ token: TOKEN, fetchFn });
  await assert.rejects(api.merge("o/r", 8, { method: "rebase" }), (error) => error.statusCode === 409 && error.conflict);
  await api.action("o/r", 8, "close");
  await api.action("o/r", 8, "rerun");
  assert.deepEqual(done, [{ state: "closed" }, HEAD, "rerun 5"]);
  await assert.rejects(api.action("o/r", 8, "explode"), /Unknown action/);
});

test("GitLab: approve with line comments, no request-changes, project merge settings, closing and re-running", async () => {
  const mr = { iid: 3, title: "Draft: MR", state: "opened", sha: HEAD, web_url: "w", diff_refs: { base_sha: "b1", start_sha: "s1", head_sha: HEAD }, head_pipeline: { id: 11 }, reviewers: [{ id: 1 }] };
  const sent = [];
  const record = (name) => (_url, init) => { sent.push([name, init.body ? body(init) : null]); return json({}); };
  const P = `${GL}/api/v4/projects/grp%2Fapp`;
  const { fetchFn } = mockFetch({
    [`GET ${P}/merge_requests/3`]: () => json(mr),
    [`GET ${P}/merge_requests/3/commits`]: () => json([{ message: "fix: b\n\nCo-Authored-By: Codex <x@y>" }, { message: "feat: a" }]),
    [`POST ${P}/merge_requests/3/discussions`]: record("discussion"),
    [`POST ${P}/merge_requests/3/notes`]: record("note"),
    [`POST ${P}/merge_requests/3/approve`]: record("approve"),
    [`PUT ${P}/merge_requests/3/merge`]: record("merge"),
    [`PUT ${P}/merge_requests/3`]: record("update"),
    [`GET ${GL}/api/v4/users`]: (url) => json(url.searchParams.get("username") === "sam" ? [{ id: 7 }] : []),
    [`POST ${P}/pipelines/11/retry`]: record("retry"),
  });
  const api = gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn, lookup: publicLookup });
  await api.review("grp/app", 3, { event: "approve", body: "LGTM", commit: HEAD, comments: [{ path: "a.rb", line: 4, side: "RIGHT", body: "nit" }, { path: "a.rb", line: 2, side: "LEFT", body: "gone" }] });
  assert.deepEqual(sent.map(([name]) => name), ["discussion", "discussion", "note", "approve"]);
  assert.deepEqual(sent[0][1].position, { position_type: "text", base_sha: "b1", start_sha: "s1", head_sha: HEAD, old_path: "a.rb", new_path: "a.rb", new_line: 4 });
  assert.equal(sent[1][1].position.old_line, 2);
  assert.deepEqual(sent[3][1], { sha: HEAD });
  await assert.rejects(api.review("grp/app", 3, { event: "request-changes", body: "no" }), (error) => error.statusCode === 501 && error.publicCode === "provider-unsupported");
  await assert.rejects(api.setViewed("grp/app", 3, "a.rb", true), (error) => error.statusCode === 501);
  await assert.rejects(api.merge("grp/app", 3, { method: "rebase" }), (error) => error.statusCode === 501);
  await assert.rejects(api.merge("grp/app", 3, { expectedHead: "c".repeat(40) }), (error) => error.statusCode === 409 && error.head === HEAD);
  sent.length = 0;
  assert.deepEqual(await api.merge("grp/app", 3, { method: "squash", expectedHead: HEAD }), { merged: true, auto: false, method: "squash", number: 3 });
  assert.deepEqual(sent[0][1], { squash: true, should_remove_source_branch: true, sha: HEAD, squash_commit_message: "MR (!3)\n\nfeat: a\n\nfix: b" });
  await api.merge("grp/app", 3, { method: "merge", auto: true, deleteBranch: false });
  assert.deepEqual(sent[1][1], { squash: false, should_remove_source_branch: false, sha: HEAD, merge_when_pipeline_succeeds: true, auto_merge: true });
  sent.length = 0;
  await api.action("grp/app", 3, "close");
  await api.action("grp/app", 3, "ready");
  await api.action("grp/app", 3, "reviewers", "@sam");
  await api.action("grp/app", 3, "rerun");
  assert.deepEqual(sent, [["update", { state_event: "close" }], ["update", { title: "MR" }], ["update", { reviewer_ids: [1, 7] }], ["retry", null]]);
  await assert.rejects(api.action("grp/app", 3, "reviewers", "ghost"), (error) => error.statusCode === 404);
});

test("capabilities: GitHub repository merge settings, GitLab squash option and viewer", async () => {
  const gh = mockFetch({
    "POST https://api.github.com/graphql": () => json({ data: { viewer: { login: "octo" }, repository: { squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true, autoMergeAllowed: false, pullRequest: {
      ...githubPrNode, id: "PR_1", body: "", author: { login: "octo" }, reviews: { nodes: [] }, latestReviews: { nodes: [] }, comments: { nodes: [] }, commits: { nodes: [] }, files: { nodes: [{ path: "a", additions: 1, deletions: 0, viewerViewedState: "VIEWED" }] }, reviewRequests: { nodes: [] },
    } } } }),
  });
  const pr = await githubClient({ token: TOKEN, fetchFn: gh.fetchFn }).prDetail("o/r", 8);
  assert.equal(pr.nodeId, "PR_1");
  assert.equal(pr.files[0].viewed, "VIEWED");
  assert.deepEqual(pr.can.mergeMethods, ["squash", "rebase"]);
  assert.equal(pr.can.autoMerge, false);
  assert.equal(pr.can.approve, false, "GitHub refuses approving one's own PR");
  assert.equal(pr.can.viewed, true);

  const P = `${GL}/api/v4/projects/grp%2Fapp`;
  const gl = mockFetch({
    [`GET ${P}/merge_requests/3`]: () => json({ iid: 3, title: "MR", state: "opened", sha: HEAD, source_branch: "x", target_branch: "main", author: { username: "t" }, diff_refs: { head_sha: HEAD } }),
    [`GET ${P}/merge_requests/3/discussions`]: () => json([]),
    [`GET ${P}/merge_requests/3/commits`]: () => json([]),
    [`GET ${P}/merge_requests/3/diffs`]: () => json([]),
    [`GET ${P}`]: () => json({ squash_option: "never" }),
    [`GET ${GL}/api/v4/user`]: () => json({ username: "tanuki" }),
  });
  const mr = await gitlabClient({ baseUrl: GL, token: TOKEN, fetchFn: gl.fetchFn, lookup: publicLookup }).prDetail("grp/app", 3);
  assert.equal(mr.viewer, "tanuki");
  assert.deepEqual(mr.can.mergeMethods, ["merge"]);
  assert.equal(mr.can.requestChanges, false);
  assert.equal(mr.can.viewed, false);
  assert.equal(mr.can.rerun, false);
});

test("GitHub Enterprise: REST under /api/v3, GraphQL at /api/graphql, clone URLs on the server, address re-checked", async () => {
  const GHE = "https://ghe.example.com";
  const { fetchFn, calls } = mockFetch({
    [`GET ${GHE}/api/v3/user`]: () => json({ login: "octo", name: "Octo" }),
    [`GET ${GHE}/api/v3/repos/octo/app`]: () => json({ full_name: "octo/app", name: "app", default_branch: "main", html_url: `${GHE}/octo/app`, private: true }),
    [`POST ${GHE}/api/graphql`]: () => json({ data: { repository: { pullRequests: { nodes: [] } } } }),
  });
  const api = githubClient({ baseUrl: GHE, token: TOKEN, fetchFn, lookup: publicLookup });
  assert.equal(api.web, GHE);
  assert.equal(api.cloneUrl("octo/app"), `${GHE}/octo/app.git`);
  assert.equal((await api.user()).login, "octo");
  assert.equal((await api.repo("octo/app")).cloneUrl, `${GHE}/octo/app.git`);
  assert.deepEqual(await api.listPrs("octo/app"), []);
  assert.deepEqual(calls.map((call) => `${call.init.method || "GET"} ${call.url.pathname}`), ["GET /api/v3/user", "GET /api/v3/repos/octo/app", "POST /api/graphql"]);
  for (const call of calls) assert.equal(call.init.headers.authorization, `Bearer ${TOKEN}`);
  // github.com is unchanged when given explicitly.
  assert.equal(githubClient({ baseUrl: "https://github.com", token: TOKEN, fetchFn }).cloneUrl("octo/app"), "https://github.com/octo/app.git");
  const internal = githubClient({ baseUrl: GHE, token: TOKEN, fetchFn, lookup: async () => [{ address: "10.0.0.8", family: 4 }] });
  const before = calls.length;
  await assert.rejects(internal.user(), (error) => error.statusCode === 403);
  await assert.rejects(internal.listPrs("octo/app"), (error) => error.statusCode === 403);
  assert.equal(calls.length, before);
});

test("GitHub: a file is read at the tip of a branch, null when the branch does not have it", async () => {
  const { fetchFn, calls } = mockFetch({ "GET https://api.github.com/repos/octo/app/contents/REVIEW.md": (url) => (url.searchParams.get("ref") === "refs/heads/main" ? new Response("rules") : new Response("{}", { status: 404 })) });
  const api = githubClient({ token: TOKEN, fetchFn });
  assert.equal(await api.branchFile("octo/app", "main", "REVIEW.md"), "rules");
  assert.equal(calls[0].init.headers.accept, "application/vnd.github.raw+json");
  assert.equal(await api.branchFile("octo/app", "feature", "REVIEW.md"), null);
  await assert.rejects(api.branchFile("octo/app", "../x", "REVIEW.md"), /branch/);
});
