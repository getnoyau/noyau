// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { agentToken } from "./agent-tokens.js";
import { createGitRemote } from "./git-remote.js";
import { startForge } from "./test-support/fake-forge.js";
import { startServer } from "./test-support/real-server.js";

const run = promisify(execFile);
const TOKEN = "glpat-integration-secret-42";
const BASE64 = Buffer.from(`oauth2:${TOKEN}`).toString("base64");
const author = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
const g = (cwd, ...args) => run("git", [...author, ...args], { cwd }).then(({ stdout }) => stdout.trim());
const REPO = "/projects/grp%2Fapp";

async function forgeFixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-forge-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bare = path.join(dir, "grp", "app.git");
  await fs.mkdir(path.dirname(bare), { recursive: true });
  await run("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const seed = path.join(dir, "seed");
  await fs.mkdir(seed);
  await g(seed, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(seed, "README.md"), "hello\n");
  await g(seed, "add", ".");
  await g(seed, "commit", "-q", "-m", "init");
  await g(seed, "push", "-q", bare, "main");
  const mrs = [];
  const control = { limited: false, writes: [] };
  const write = (name, extra = () => ({})) => ({ body }) => { control.writes.push([name, body]); return { status: 201, json: { id: control.writes.length, ...extra(body) } }; };
  let web = "";
  const forge = await startForge(t, { root: dir, token: TOKEN, api: {
    "GET /user": () => ({ username: "tanuki", name: "Tanuki" }),
    "GET /projects": () => ({ json: [{ path_with_namespace: "grp/app", name: "app", visibility: "private", default_branch: "main", web_url: `${web}/grp/app` }] }),
    [`GET ${REPO}`]: () => ({ id: 1, path_with_namespace: "grp/app", name: "app", default_branch: "main", web_url: `${web}/grp/app`, visibility: "private" }),
    [`GET ${REPO}/repository/branches`]: () => ({ json: [{ name: "main", default: true, protected: true }, { name: "dev", default: false, protected: false }] }),
    [`GET ${REPO}/protected_branches`]: () => ({ json: [{ name: "main" }, { name: "release/*" }] }),
    [`GET ${REPO}/merge_requests`]: ({ url }) => ({ json: mrs.filter((mr) => !url.searchParams.get("source_branch") || mr.source_branch === url.searchParams.get("source_branch")) }),
    [`POST ${REPO}/merge_requests`]: ({ body }) => { const mr = { iid: mrs.length + 3, title: body.title, web_url: `${web}/grp/app/-/merge_requests/${mrs.length + 3}`, state: "opened", source_branch: body.source_branch, target_branch: body.target_branch, author: { username: "tanuki" }, head_pipeline: { id: 11 } }; mrs.push(mr); return { status: 201, json: mr }; },
    [`GET ${REPO}/merge_requests/3`]: () => (control.limited ? { status: 429, headers: { "retry-after": "1" }, json: { message: "429 Too Many Requests" } } : mrs[0] || { status: 404, json: { message: "404" } }),
    [`GET ${REPO}/merge_requests/3/pipelines`]: () => ({ json: [{ id: 11, status: "failed", web_url: "p" }] }),
    [`GET ${REPO}/merge_requests/3/discussions`]: () => ({ json: [{ notes: [{ id: 5, body: "Handle the empty list", author: { username: "rev" }, resolvable: true, resolved: false, position: { new_path: "fix.txt", new_line: 1 } }] }] }),
    [`GET ${REPO}/pipelines/11/jobs`]: () => ({ json: [{ id: 21, name: "unit", stage: "test", status: "failed", web_url: "j" }] }),
    [`GET ${REPO}/jobs/21/trace`]: () => ({ text: "step 1\nAssertionError: boom\n" }),
    [`GET ${REPO}/merge_requests/3/commits`]: () => ({ json: [{ message: "fix: handle it\n\nCo-Authored-By: Claude <noreply@anthropic.com>" }] }),
    [`GET ${REPO}/merge_requests/3/diffs`]: () => ({ json: [{ old_path: "fix.txt", new_path: "fix.txt", new_file: true, diff: "@@ -0,0 +1 @@\n+fix\n" }] }),
    [`POST ${REPO}/merge_requests/3/notes`]: write("note"),
    [`POST ${REPO}/merge_requests/3/approve`]: write("approve"),
    [`PUT ${REPO}/merge_requests/3`]: write("update", (body) => { if (body.state_event === "close") mrs[0].state = "closed"; if (body.state_event === "reopen") mrs[0].state = "opened"; return mrs[0]; }),
    // Like GitLab: the merge is refused (409) when the sha sent is no longer the MR head.
    [`PUT ${REPO}/merge_requests/3/merge`]: ({ body }) => {
      if (body.sha && body.sha !== mrs[0].sha) return { status: 409, json: { message: "SHA does not match HEAD of source branch" } };
      control.writes.push(["merge", body]);
      mrs[0].state = "merged";
      return { json: mrs[0] };
    },
  } });
  web = forge.url;
  return { dir, bare, seed, forge, mrs, control };
}

test("connected GitLab account: per-profile, human-only, clone, guarded push, MR and feedback", { timeout: 180_000 }, async (t) => {
  const fixture = await forgeFixture(t);
  const FORGE_PROJECT = "project-forge-cccccc";
  let cloneDir = null;
  const { master, alex, sam, anyone, data } = await startServer(t, {
    env: { NOYAU_GIT_ALLOW_PRIVATE_HOSTS: "1", NOYAU_PR_WATCH_INTERVAL_MS: "300" },
    prepare: async ({ dir: root, data: dataDir }) => {
      // A project already cloned through an account (same transport as the clone route), with an agent working in it.
      cloneDir = path.join(root, "home", "projects", "forge-app");
      await fs.mkdir(cloneDir, { recursive: true });
      const cloneUrl = `${fixture.forge.url}/grp/app.git`;
      await createGitRemote({ mirrorsDir: path.join(dataDir, "git-providers", "mirrors"), allowPrivate: () => true }).clone({ projectId: FORGE_PROJECT, provider: "gitlab", cloneUrl, token: TOKEN, branch: "main", target: cloneDir });
      await run("git", ["config", "user.name", "Test"], { cwd: cloneDir });
      await run("git", ["config", "user.email", "test@example.com"], { cwd: cloneDir });
      const projects = JSON.parse(await fs.readFile(path.join(dataDir, "projects.json"), "utf8"));
      projects[FORGE_PROJECT] = { name: "Forge app", profileId: "alex", rootPath: cloneDir, sharing: { mode: "private", users: [] }, shared: false,
        gitRemote: { provider: "gitlab", accountId: "gitacct-0000000000000000", profileId: "alex", host: new URL(fixture.forge.url).host, login: "tanuki", repo: "grp/app", defaultBranch: "main", webUrl: `${fixture.forge.url}/grp/app`, cloneUrl } };
      await fs.writeFile(path.join(dataDir, "projects.json"), JSON.stringify(projects));
      const sessions = JSON.parse(await fs.readFile(path.join(dataDir, "sessions.json"), "utf8"));
      sessions["forge-agent"] = { profileId: "alex", projectId: FORGE_PROJECT, name: "Forge agent", assistant: "claude", cwd: cloneDir };
      await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify(sessions));
    },
  });
  const agent = anyone(agentToken(master, "alex-agent"));
  const apiToken = (await alex("POST", "/api/auth/api-tokens", { json: { name: "script", scope: "full", days: 30 } })).data.token;
  const script = anyone(apiToken);
  let accountId, clonedId;
  const projectId = FORGE_PROJECT;

  await t.test("agents and API tokens cannot reach connected accounts", async () => {
    for (const caller of [agent, script]) {
      const res = await caller("GET", "/api/git-accounts");
      assert.equal(res.status, 403, JSON.stringify(res.data));
      assert.equal((await caller("POST", "/api/git-accounts", { json: { provider: "github", token: TOKEN } })).status, 403);
    }
  });

  await t.test("a token is validated, sealed and never sent back", async () => {
    const bad = await alex("POST", "/api/git-accounts", { json: { provider: "gitlab", baseUrl: fixture.forge.url, token: "wrong-token-value-1" } });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /Token rejected/);
    const added = await alex("POST", "/api/git-accounts", { json: { provider: "gitlab", baseUrl: fixture.forge.url, token: TOKEN } });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    assert.equal(added.data.account.login, "tanuki");
    assert.equal(added.data.account.hint, "••••t-42");
    accountId = added.data.account.id;
    const listed = await alex("GET", "/api/git-accounts");
    for (const res of [added, listed]) assert.ok(!JSON.stringify(res.data).includes(TOKEN));
    const stored = await fs.readFile(path.join(data, "git-accounts", "accounts.json"), "utf8");
    assert.ok(!stored.includes(TOKEN));
  });

  await t.test("another profile, even an admin's peer, sees nothing of it", async () => {
    assert.deepEqual((await sam("GET", "/api/git-accounts")).data.accounts, []);
    assert.equal((await sam("GET", `/api/git-accounts/${accountId}/repos`)).status, 404);
    assert.equal((await sam("POST", `/api/git-accounts/${accountId}/clone`, { json: { repo: "grp/app" } })).status, 404);
    assert.equal((await sam("DELETE", `/api/git-accounts/${accountId}`)).status, 404);
  });

  await t.test("repo and branch pickers, with path validation", async () => {
    const repos = await alex("GET", `/api/git-accounts/${accountId}/repos?q=app`);
    assert.equal(repos.status, 200, JSON.stringify(repos.data));
    assert.equal(repos.data.repos[0].path, "grp/app");
    const branches = await alex("GET", `/api/git-accounts/${accountId}/branches?repo=grp/app`);
    assert.deepEqual(branches.data.branches.map((branch) => branch.name), ["main", "dev"]);
    assert.equal((await alex("GET", `/api/git-accounts/${accountId}/branches?repo=../../etc`)).status, 400);
  });

  await t.test("cloning makes a project whose repo holds no token", async () => {
    const badBranch = await alex("POST", `/api/git-accounts/${accountId}/clone`, { json: { repo: "grp/app", branch: "-x" } });
    assert.equal(badBranch.status, 400, JSON.stringify(badBranch.data));
    const res = await alex("POST", `/api/git-accounts/${accountId}/clone`, { json: { repo: "grp/app", branch: "main", name: "Forge app" } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    clonedId = res.data.project.id;
    const root = res.data.project.rootPath;
    assert.notEqual(root, cloneDir, "a clone never reuses an existing folder");
    assert.equal(path.dirname(root), path.dirname(cloneDir));
    assert.equal(res.data.project.gitRemote.repo, "grp/app");
    assert.equal(res.data.project.taskMode, "tickets", "a cloned repository starts in Tickets mode");
    assert.equal(res.data.project.gitRemote.accountId, accountId);
    assert.ok(!JSON.stringify(res.data).includes(TOKEN));
    assert.equal(await fs.readFile(path.join(root, "README.md"), "utf8"), "hello\n");
    const config = await fs.readFile(path.join(root, ".git", "config"), "utf8");
    assert.ok(!config.includes(TOKEN) && !config.includes(BASE64));
    assert.equal(await g(root, "remote", "get-url", "origin"), `${fixture.forge.url}/grp/app.git`);
    await fs.access(path.join(data, "git-providers", "mirrors", `${clonedId}.git`));
  });

  await t.test("the git panel sees the account; the default and protected branches are never pushed", async () => {
    const state = await alex("GET", "/api/sessions/forge-agent/git/state");
    assert.equal(state.status, 200, JSON.stringify(state.data));
    assert.equal(state.data.remoteProvider.kind, "gitlab");
    assert.equal(state.data.github.authenticated, true);
    assert.equal(state.data.onBase, true);
    await fs.writeFile(path.join(cloneDir, "direct.txt"), "x\n");
    const onMain = await alex("POST", "/api/sessions/forge-agent/git/ship", { json: { subject: "direct", push: true } });
    assert.equal(onMain.status, 403);
    assert.equal(onMain.data.code, "protected-branch");
    assert.equal(await g(cloneDir, "rev-list", "--count", "HEAD"), "1", "a refused push commits nothing");
    await g(cloneDir, "checkout", "-q", "-b", "release/2");
    const release = await alex("POST", "/api/sessions/forge-agent/git/ship", { json: { subject: "release", push: true } });
    assert.equal(release.status, 403);
    assert.match(release.data.error, /protected/);
  });

  await t.test("an agent branch is pushed through the mirror and its MR opened", async () => {
    await g(cloneDir, "checkout", "-q", "-b", "agent/fix");
    await fs.writeFile(path.join(cloneDir, "fix.txt"), "fix\n");
    const res = await alex("POST", "/api/sessions/forge-agent/git/ship", { json: { subject: "fix: handle it", push: true, pr: { title: "Fix it", body: "Body", draft: true } } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.push.branch, "agent/fix");
    assert.equal(res.data.pr.number, 3);
    assert.equal(fixture.mrs[0].title, "Draft: Fix it");
    assert.equal(await g(fixture.bare, "rev-parse", "agent/fix"), await g(cloneDir, "rev-parse", "HEAD"));
    const config = await fs.readFile(path.join(cloneDir, ".git", "config"), "utf8");
    assert.ok(!config.includes(TOKEN) && !config.includes(BASE64));
    const prs = await alex("GET", "/api/sessions/forge-agent/git/prs");
    assert.equal(prs.data.prs[0].number, 3);
    assert.equal(prs.data.prs[0].checks.state, "failed");
  });

  await t.test("feedback lists the failed job log and the open discussion", async () => {
    const res = await alex("GET", "/api/sessions/forge-agent/git/prs/3/feedback");
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.checks.failed[0].name, "unit");
    assert.match(res.data.checks.failed[0].log, /AssertionError: boom/);
    assert.equal(res.data.threads[0].comments[0].body, "Handle the empty list");
  });

  await t.test("watching the MR: one wake per failure, backoff on rate limits, stop at the merge", async () => {
    const linksOf = async () => (await alex("GET", "/api/sessions/forge-agent/git/links")).data.links;
    const waitFor = async (check, label) => {
      for (let tries = 0; tries < 100; tries += 1) { const link = (await linksOf())[0]; if (link && check(link)) return link; await new Promise((resolve) => setTimeout(resolve, 150)); }
      assert.fail(`timeout: ${label}`);
    };
    const linked = await alex("POST", "/api/sessions/forge-agent/git/links", { json: { number: 3, watch: true } });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    assert.equal(linked.data.link.watch, true);
    const first = (await linksOf())[0];
    assert.deepEqual(first.events.map((event) => event.kind), ["checks-failed"]);
    assert.equal(first.snapshot.checks.state, "failed");
    assert.equal(first.snapshot.feedback, undefined, "review bodies are not served with the link");
    assert.equal(first.woken, undefined);
    // Off then on again: the same failure does not wake the agent a second time.
    assert.equal((await alex("POST", "/api/sessions/forge-agent/git/links/3/watch", { json: { watch: false } })).status, 200);
    assert.equal((await alex("POST", "/api/sessions/forge-agent/git/links/3/watch", { json: { watch: true } })).status, 200);
    assert.equal((await linksOf())[0].events.length, 1);
    fixture.control.limited = true;
    const limited = await waitFor((link) => /rate limit reached/i.test(link.lastError || ""), "rate limit recorded");
    assert.equal(limited.failures, 0);
    assert.ok(Date.parse(limited.nextCheckAt) > Date.now() - 2000);
    fixture.control.limited = false;
    fixture.mrs[0].state = "merged";
    const merged = await waitFor((link) => !link.watch, "watch stopped");
    assert.equal(merged.stoppedReason, "merged");
    assert.deepEqual(merged.events.map((event) => event.kind), ["merged", "checks-failed"]);
    fixture.mrs[0].state = "opened";
  });

  await t.test("the owner reviews, comments, closes and merges through the account; GitLab's gaps answer 501", async () => {
    const pr = (suffix, json) => alex("POST", `/api/sessions/forge-agent/git/prs/3${suffix}`, { json });
    fixture.mrs[0].sha = await g(fixture.bare, "rev-parse", "agent/fix");
    const detail = await alex("GET", "/api/sessions/forge-agent/git/prs/3");
    assert.equal(detail.status, 200, JSON.stringify(detail.data));
    assert.equal(detail.data.viewer, "tanuki");
    assert.equal(detail.data.can.requestChanges, false);
    assert.equal(detail.data.can.viewed, false);
    const approved = await pr("/review", { event: "approve", body: "Looks good", commit: fixture.mrs[0].sha });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    assert.equal((await pr("/comment", { body: "Merging after CI" })).status, 200);
    assert.deepEqual(fixture.control.writes.map(([name]) => name), ["note", "approve", "note"]);
    assert.deepEqual(fixture.control.writes[1][1], { sha: fixture.mrs[0].sha });
    for (const [suffix, json] of [["/review", { event: "request-changes", body: "no" }], ["/viewed", { path: "fix.txt", viewed: true }]]) {
      const res = await pr(suffix, json);
      assert.equal(res.status, 501, suffix);
      assert.equal(res.data.code, "provider-unsupported");
    }
    assert.equal((await pr("/action", { action: "close" })).status, 200);
    assert.equal(fixture.mrs[0].state, "closed");
    assert.equal((await pr("/action", { action: "reopen" })).status, 200);
    // A review against an older head never merges newer commits.
    const stale = await pr("/merge", { method: "squash", expectedHead: "0".repeat(40) });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.head, fixture.mrs[0].sha);
    const merged = await pr("/merge", { method: "squash", expectedHead: fixture.mrs[0].sha, deleteBranch: true });
    assert.equal(merged.status, 200, JSON.stringify(merged.data));
    assert.equal(merged.data.merged, true);
    const [, sent] = fixture.control.writes.find(([name]) => name === "merge");
    assert.equal(sent.squash, true);
    assert.equal(sent.should_remove_source_branch, true);
    assert.equal(sent.squash_commit_message, "Fix it (!3)\n\nfix: handle it");
    fixture.mrs[0].state = "opened";
  });

  await t.test("a project member who does not own the account is refused, not sent to the host gh", async () => {
    const shared = await alex("PATCH", `/api/projects/${projectId}`, { json: { sharing: { mode: "users", users: [{ id: "sam", access: "write" }] } } });
    assert.equal(shared.status, 200, JSON.stringify(shared.data));
    const state = await sam("GET", "/api/sessions/forge-agent/git/state");
    assert.equal(state.status, 200, JSON.stringify(state.data));
    assert.equal(state.data.remoteProvider.restricted, true);
    for (const [method, url] of [["GET", "/api/sessions/forge-agent/git/prs"], ["GET", "/api/sessions/forge-agent/git/prs/3/feedback"], ["POST", "/api/sessions/forge-agent/git/fetch"], ["POST", "/api/sessions/forge-agent/git/links/3/watch"],
      ["POST", "/api/sessions/forge-agent/git/prs/3/review"], ["POST", "/api/sessions/forge-agent/git/prs/3/comment"], ["POST", "/api/sessions/forge-agent/git/prs/3/merge"],
      ["POST", "/api/sessions/forge-agent/git/prs/3/viewed"], ["POST", "/api/sessions/forge-agent/git/prs/3/action"]]) {
      const res = await sam(method, url, method === "GET" ? {} : { json: {} });
      assert.equal(res.status, 403, `${method} ${url}`);
      assert.equal(res.data.code, "provider-owner");
    }
    const push = await sam("POST", "/api/sessions/forge-agent/git/ship", { json: { push: true } });
    assert.equal(push.status, 403);
    const writes = fixture.control.writes.length;
    await sam("POST", "/api/sessions/forge-agent/git/prs/3/merge", { json: { method: "squash" } });
    assert.equal(fixture.control.writes.length, writes, "a refused member never reaches the forge");
  });

  await t.test("no request ever carried the token anywhere but its header", async () => {
    assert.ok(fixture.forge.seen.every((hit) => !hit.path.includes(TOKEN)));
  });

  await t.test("deleting the project drops its mirror; removing the account keeps the project", async () => {
    const mirror = path.join(data, "git-providers", "mirrors", `${clonedId}.git`);
    await fs.access(mirror);
    assert.equal((await alex("DELETE", `/api/projects/${clonedId}`)).status, 204);
    await assert.rejects(fs.access(mirror));
    assert.equal((await alex("DELETE", `/api/git-accounts/${accountId}`)).status, 200);
    assert.deepEqual((await alex("GET", "/api/git-accounts")).data.accounts, []);
  });
});

// GitHub Enterprise Server: same fake forge, GitHub flavor (REST /api/v3, GraphQL /api/graphql, git user x-access-token).
test("connected GitHub Enterprise account: connect with a server address, clone from it, push and open a PR", { timeout: 180_000 }, async (t) => {
  const GHE_TOKEN = "ghp_enterprise-integration-secret-7";
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ghe-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bare = path.join(dir, "octo", "app.git");
  await fs.mkdir(path.dirname(bare), { recursive: true });
  await run("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const seed = path.join(dir, "seed");
  await fs.mkdir(seed);
  await g(seed, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(seed, "README.md"), "enterprise\n");
  await g(seed, "add", ".");
  await g(seed, "commit", "-q", "-m", "init");
  await g(seed, "push", "-q", bare, "main");
  const pulls = [];
  let web = "";
  const repoJson = () => ({ full_name: "octo/app", name: "app", private: true, default_branch: "main", html_url: `${web}/octo/app`, permissions: { push: true } });
  const prNode = (pr) => ({ number: pr.number, title: pr.title, url: pr.html_url, state: "OPEN", isDraft: pr.draft, headRefName: pr.head, baseRefName: pr.base, headRefOid: "0", author: { login: "octo" }, labels: { nodes: [] }, commits: { nodes: [] } });
  const forge = await startForge(t, { root: dir, token: GHE_TOKEN, flavor: "github", api: {
    "GET /user": () => ({ login: "octo", name: "Octo" }),
    "GET /user/repos": () => ({ json: [repoJson()] }),
    "GET /repos/octo/app": repoJson,
    "GET /repos/octo/app/branches": () => ({ json: [{ name: "main", protected: true }, { name: "dev", protected: false }] }),
    "GET /repos/octo/app/branches/main": () => ({ name: "main", protected: true }),
    "POST /repos/octo/app/pulls": ({ body }) => { const pr = { number: 7, html_url: `${web}/octo/app/pull/7`, ...body }; pulls.push(pr); return { status: 201, json: pr }; },
    "POST /graphql": () => ({ data: { repository: { pullRequests: { nodes: pulls.map(prNode) } } } }),
  } });
  web = forge.url;
  const cloneUrl = `${forge.url}/octo/app.git`;
  const host = new URL(forge.url).host;
  let cloneDir = null;
  const { alex } = await startServer(t, {
    env: { NOYAU_GIT_ALLOW_PRIVATE_HOSTS: "1" },
    prepare: async ({ dir: root, data: dataDir }) => {
      cloneDir = path.join(root, "home", "projects", "ghe-app");
      await fs.mkdir(cloneDir, { recursive: true });
      await createGitRemote({ mirrorsDir: path.join(dataDir, "git-providers", "mirrors"), allowPrivate: () => true }).clone({ projectId: "project-ghe-dddddd", provider: "github", cloneUrl, token: GHE_TOKEN, branch: "main", target: cloneDir });
      await run("git", ["config", "user.name", "Test"], { cwd: cloneDir });
      await run("git", ["config", "user.email", "test@example.com"], { cwd: cloneDir });
      const projects = JSON.parse(await fs.readFile(path.join(dataDir, "projects.json"), "utf8"));
      projects["project-ghe-dddddd"] = { name: "GHE app", profileId: "alex", rootPath: cloneDir, sharing: { mode: "private", users: [] }, shared: false,
        gitRemote: { provider: "github", accountId: "gitacct-0000000000000000", profileId: "alex", host, login: "octo", repo: "octo/app", defaultBranch: "main", webUrl: `${forge.url}/octo/app`, cloneUrl } };
      await fs.writeFile(path.join(dataDir, "projects.json"), JSON.stringify(projects));
      const sessions = JSON.parse(await fs.readFile(path.join(dataDir, "sessions.json"), "utf8"));
      sessions["ghe-agent"] = { profileId: "alex", projectId: "project-ghe-dddddd", name: "GHE agent", assistant: "claude", cwd: cloneDir };
      await fs.writeFile(path.join(dataDir, "sessions.json"), JSON.stringify(sessions));
    },
  });
  let accountId;

  await t.test("the account is checked against the server's /api/v3 and keeps its address", async () => {
    const added = await alex("POST", "/api/git-accounts", { json: { provider: "github", baseUrl: `${forge.url}/`, token: GHE_TOKEN } });
    assert.equal(added.status, 201, JSON.stringify(added.data));
    assert.equal(added.data.account.baseUrl, forge.url);
    assert.equal(added.data.account.host, host);
    assert.equal(added.data.account.login, "octo");
    accountId = added.data.account.id;
    assert.ok(!JSON.stringify(added.data).includes(GHE_TOKEN));
  });

  await t.test("repositories are listed and cloned from the Enterprise host", async () => {
    const repos = await alex("GET", `/api/git-accounts/${accountId}/repos`);
    assert.equal(repos.status, 200, JSON.stringify(repos.data));
    assert.equal(repos.data.repos[0].path, "octo/app");
    // A default style chosen by the owner wins over the Tickets default of cloned repositories.
    assert.equal((await alex("PATCH", "/api/todos/settings", { json: { defaultTaskMode: "kanban" } })).status, 200);
    const res = await alex("POST", `/api/git-accounts/${accountId}/clone`, { json: { repo: "octo/app", branch: "main", name: "GHE clone" } });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.project.taskMode ?? null, null);
    const root = res.data.project.rootPath;
    assert.equal(await fs.readFile(path.join(root, "README.md"), "utf8"), "enterprise\n");
    assert.equal(await g(root, "remote", "get-url", "origin"), cloneUrl);
    assert.ok(!(await fs.readFile(path.join(root, ".git", "config"), "utf8")).includes(GHE_TOKEN));
  });

  await t.test("an agent branch is pushed to the server and its PR opened there", async () => {
    await g(cloneDir, "checkout", "-q", "-b", "agent/ghe");
    await fs.writeFile(path.join(cloneDir, "ghe.txt"), "ghe\n");
    const res = await alex("POST", "/api/sessions/ghe-agent/git/ship", { json: { subject: "feat: enterprise", push: true, pr: { title: "Enterprise", body: "Body" } } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.pr.number, 7);
    assert.equal(pulls[0].head, "agent/ghe");
    assert.equal(await g(bare, "rev-parse", "agent/ghe"), await g(cloneDir, "rev-parse", "HEAD"));
    const prs = await alex("GET", "/api/sessions/ghe-agent/git/prs");
    assert.equal(prs.status, 200, JSON.stringify(prs.data));
    assert.equal(prs.data.prs[0].number, 7);
  });

  await t.test("every API call went to /api/v3 or /api/graphql, the token only in headers", async () => {
    const api = forge.seen.filter((hit) => hit.path.startsWith("/api/"));
    assert.ok(api.length > 0);
    assert.ok(api.every((hit) => hit.path.startsWith("/api/v3/") || hit.path === "/api/graphql"));
    assert.ok(api.some((hit) => hit.path === "/api/graphql"));
    assert.ok(forge.seen.every((hit) => !hit.path.includes(GHE_TOKEN)));
  });
});
