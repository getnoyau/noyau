// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { pullRequestListError, pullRequestRepo } from "./git-hosting.js";
import { gitRoutes } from "./git-routes.js";

test("gh failures behind the PR list become codes the picker can explain", () => {
  const code = (message) => pullRequestListError(new Error(message)).publicCode;
  assert.equal(code("failed to run git: fatal: not a git repository (or any of the parent directories): .git"), "no-repo");
  assert.equal(code("failed to run git: fatal: ni ceci ni aucun de ses répertoires parents n'est un dépôt git : .git"), "no-repo");
  assert.equal(code("no git remotes found"), "no-remote");
  assert.equal(code("none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`"), "not-github");
  assert.equal(code("To get started with GitHub CLI, please run:  gh auth login"), "gh-auth");
  assert.equal(pullRequestListError(new Error("HTTP 502: bad gateway")).message, "HTTP 502: bad gateway", "anything else is kept as is");
  const missing = Object.assign(new Error("absent"), { missing: true });
  assert.equal(pullRequestListError(missing), missing);
});

test("the repo name comes from gh, and is null when gh cannot tell", async () => {
  assert.equal(await pullRequestRepo("/r", { gh: async () => "getnoyau/noyau\n" }), "getnoyau/noyau");
  assert.equal(await pullRequestRepo("/r", { gh: async () => null }), null);
});

async function serve(gh) {
  const app = express();
  app.use("/api/sessions", gitRoutes({ session: () => ({ cwd: "/work" }), links: null, gh }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message, ...(error.publicCode ? { code: error.publicCode } : {}) }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  const get = async (path) => { const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`); return { status: response.status, body: await response.json() }; };
  return { get, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("GET /git/prs names the repo it searched, and says why it could not", async () => {
  let failure = null;
  let repoCalls = 0;
  const gh = async (_cwd, args) => {
    if (args[0] === "repo") { repoCalls += 1; return "acme/shop\n"; }
    if (failure) throw failure;
    return "[]";
  };
  const api = await serve(gh);
  try {
    assert.deepEqual((await api.get("/api/sessions/s1/git/prs?state=open")).body, { prs: [], repo: "acme/shop" });
    await api.get("/api/sessions/s1/git/prs?state=all");
    assert.equal(repoCalls, 1, "the repo name is cached per folder");
    failure = new Error("no git remotes found");
    assert.deepEqual(await api.get("/api/sessions/s1/git/prs"), { status: 409, body: { error: "This project has no remote repository.", code: "no-remote" } });
    failure = Object.assign(new Error("La CLI GitHub (gh) n'est pas installée sur cette machine."), { statusCode: 501, missing: true });
    assert.equal((await api.get("/api/sessions/s1/git/prs")).body.code, "gh-missing");
  } finally { await api.close(); }
});

test("merging is refused while the second-model review gate says so", async () => {
  const merges = [];
  let refusal = "The second AI review has not approved \"Fix login\" yet: merging is locked for this project.";
  const asked = [];
  const app = express();
  app.use(express.json());
  app.use("/api/sessions", gitRoutes({ session: () => ({ cwd: "/work" }), links: null, gh: async (_cwd, args) => { merges.push(args); return args[0] === "repo" ? "acme/shop\n" : args[1] === "view" ? JSON.stringify({ state: "OPEN", headRefOid: "abc", title: "Fix", number: 7, commits: [] }) : ""; }, mergeGate: async (where) => { asked.push(where); return refusal; } }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  const post = async (path) => { const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return { status: response.status, body: await response.json() }; };
  try {
    const refused = await post("/api/sessions/s1/git/prs/7/merge");
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /merging is locked/);
    assert.deepEqual(asked, [{ sessionId: "s1", prNumber: 7 }]);
    assert.equal((await post("/api/sessions/s1/git/prs/7/merge-stack")).status, 409);
    assert.equal(merges.filter((args) => args[0] === "pr" && args[1] === "merge").length, 0, "gh never ran a merge");
    assert.equal(merges.length, 0, "gh is not even asked about the PR");
    refusal = null;
    assert.equal((await post("/api/sessions/s1/git/prs/7/merge")).status, 200);
    assert.ok(merges.some((args) => args[0] === "pr" && args[1] === "merge"), "approved: the merge goes through");
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
