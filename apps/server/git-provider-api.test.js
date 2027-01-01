// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { githubClient } from "./git-provider-api.js";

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

test("GitHub: redirects are not followed with the token", async () => {
  const { fetchFn, calls } = mockFetch({ "GET https://api.github.com/user": () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }) });
  await assert.rejects(githubClient({ token: TOKEN, fetchFn }).user(), /redirect/);
  assert.equal(calls.length, 1);
});

const body = (init) => JSON.parse(init.body);
const HEAD = "a".repeat(40);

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
